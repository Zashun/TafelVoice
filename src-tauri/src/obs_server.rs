use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Clone, Serialize, Deserialize)]
struct ObsRequest {
    #[serde(rename = "clientId")]
    client_id: String,
    #[serde(rename = "userId")]
    user_id: String,
    mode: String,
}

#[derive(Deserialize)]
struct SdpPayload {
    #[serde(rename = "clientId")]
    client_id: String,
    sdp: String,
}

struct SignalEntry {
    sdp: String,
    created: Instant,
}

#[derive(Default)]
struct ObsSignalStore {
    pending: Vec<(ObsRequest, Instant)>,
    offers: HashMap<String, SignalEntry>,
    answers: HashMap<String, SignalEntry>,
}

impl ObsSignalStore {
    fn prune(&mut self) {
        let ttl = Duration::from_secs(30);
        self.pending.retain(|(_, ts)| ts.elapsed() < ttl);
        self.offers.retain(|_, v| v.created.elapsed() < ttl);
        self.answers.retain(|_, v| v.created.elapsed() < ttl);
    }
}

#[derive(Clone)]
pub struct ObsServerState {
    pub port: u16,
    pub running: bool,
}

pub fn start_obs_http_server() -> ObsServerState {
    let listener = TcpListener::bind("127.0.0.1:47821")
        .or_else(|_| TcpListener::bind("127.0.0.1:0"));

    let listener = match listener {
        Ok(l) => l,
        Err(_) => {
            return ObsServerState {
                port: 0,
                running: false,
            };
        }
    };

    let port = listener.local_addr().map(|a| a.port()).unwrap_or(47821);
    let store = Arc::new(Mutex::new(ObsSignalStore::default()));

    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let store_clone = Arc::clone(&store);
            thread::spawn(move || {
                handle_client(stream, store_clone, port);
            });
        }
    });

    ObsServerState {
        port,
        running: true,
    }
}

fn send_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &str,
) {
    let bytes = body.as_bytes();
    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n",
        bytes.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(bytes);
    let _ = stream.flush();
}

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, String)> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut buffer = Vec::with_capacity(4096);
    let mut temp = [0u8; 2048];
    let mut header_end: Option<usize> = None;
    let mut content_length: usize = 0;

    loop {
        match stream.read(&mut temp) {
            Ok(0) => break,
            Ok(n) => {
                buffer.extend_from_slice(&temp[..n]);
                if header_end.is_none() {
                    if let Some(pos) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        let headers_str = String::from_utf8_lossy(&buffer[..pos]);
                        for line in headers_str.lines() {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.trim().eq_ignore_ascii_case("content-length") {
                                    content_length = v.trim().parse::<usize>().unwrap_or(0);
                                }
                            }
                        }
                    }
                }
                if let Some(end) = header_end {
                    if buffer.len() >= end + content_length || buffer.len() > 256 * 1024 {
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }

    let end = header_end?;
    let header_str = String::from_utf8_lossy(&buffer[..end]);
    let mut lines = header_str.lines();
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_string();
    let raw_path = parts.next()?.to_string();
    let path = raw_path.split('?').next().unwrap_or(&raw_path).to_string();

    let body_slice = &buffer[end..buffer.len().min(end + content_length)];
    let body = String::from_utf8_lossy(body_slice).to_string();

    Some((method, path, body))
}

fn handle_client(mut stream: TcpStream, store: Arc<Mutex<ObsSignalStore>>, port: u16) {
    let Some((method, path, body)) = read_http_request(&mut stream) else {
        return;
    };

    if method == "OPTIONS" {
        send_response(&mut stream, "204 No Content", "text/plain", "");
        return;
    }

    if method == "GET" && path == "/obs/health" {
        let payload = serde_json::json!({ "ok": true, "port": port }).to_string();
        send_response(&mut stream, "200 OK", "application/json", &payload);
        return;
    }

    if method == "GET" && path.starts_with("/obs/peer/") {
        let user_id = path.trim_start_matches("/obs/peer/").trim_matches('/');
        let html = build_obs_overlay_html(user_id, "peer");
        send_response(&mut stream, "200 OK", "text/html; charset=utf-8", &html);
        return;
    }

    if method == "GET" && path.starts_with("/obs/audio/") {
        let user_id = path.trim_start_matches("/obs/audio/").trim_matches('/');
        let html = build_obs_overlay_html(user_id, "audio");
        send_response(&mut stream, "200 OK", "text/html; charset=utf-8", &html);
        return;
    }

    // Signaling endpoints between OBS Browser Source and TafelVoice desktop app
    if method == "POST" && path == "/obs/api/request" {
        if let Ok(req) = serde_json::from_str::<ObsRequest>(&body) {
            if let Ok(mut guard) = store.lock() {
                guard.prune();
                guard.pending.retain(|(r, _)| r.client_id != req.client_id);
                guard.pending.push((req, Instant::now()));
            }
            send_response(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#);
        } else {
            send_response(&mut stream, "400 Bad Request", "application/json", r#"{"error":"invalid"}"#);
        }
        return;
    }

    if method == "GET" && path == "/obs/api/pending" {
        let items: Vec<ObsRequest> = if let Ok(mut guard) = store.lock() {
            guard.prune();
            guard.pending.drain(..).map(|(r, _)| r).collect()
        } else {
            Vec::new()
        };
        let json = serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string());
        send_response(&mut stream, "200 OK", "application/json", &json);
        return;
    }

    if method == "POST" && path == "/obs/api/offer" {
        if let Ok(payload) = serde_json::from_str::<SdpPayload>(&body) {
            if let Ok(mut guard) = store.lock() {
                guard.prune();
                guard.offers.insert(
                    payload.client_id,
                    SignalEntry {
                        sdp: payload.sdp,
                        created: Instant::now(),
                    },
                );
            }
            send_response(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#);
        } else {
            send_response(&mut stream, "400 Bad Request", "application/json", r#"{"error":"invalid"}"#);
        }
        return;
    }

    if method == "GET" && path.starts_with("/obs/api/offer/") {
        let client_id = path.trim_start_matches("/obs/api/offer/").trim_matches('/');
        let sdp = if let Ok(mut guard) = store.lock() {
            guard.offers.remove(client_id).map(|e| e.sdp)
        } else {
            None
        };
        let json = serde_json::json!({ "sdp": sdp }).to_string();
        send_response(&mut stream, "200 OK", "application/json", &json);
        return;
    }

    if method == "POST" && path == "/obs/api/answer" {
        if let Ok(payload) = serde_json::from_str::<SdpPayload>(&body) {
            if let Ok(mut guard) = store.lock() {
                guard.prune();
                guard.answers.insert(
                    payload.client_id,
                    SignalEntry {
                        sdp: payload.sdp,
                        created: Instant::now(),
                    },
                );
            }
            send_response(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#);
        } else {
            send_response(&mut stream, "400 Bad Request", "application/json", r#"{"error":"invalid"}"#);
        }
        return;
    }

    if method == "GET" && path.starts_with("/obs/api/answer/") {
        let client_id = path.trim_start_matches("/obs/api/answer/").trim_matches('/');
        let sdp = if let Ok(mut guard) = store.lock() {
            guard.answers.remove(client_id).map(|e| e.sdp)
        } else {
            None
        };
        let json = serde_json::json!({ "sdp": sdp }).to_string();
        send_response(&mut stream, "200 OK", "application/json", &json);
        return;
    }

    send_response(&mut stream, "404 Not Found", "text/plain", "Not Found");
}

fn escape_js(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
}

fn build_obs_overlay_html(user_id: &str, mode: &str) -> String {
    let safe_user = escape_js(user_id);
    let safe_mode = escape_js(mode);
    let is_video = mode == "peer";

    format!(
        r#"<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <title>TafelVoice OBS {safe_mode} - {safe_user}</title>
  <style>
    html, body {{
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: transparent !important;
    }}
    #video, #chromaCanvas {{
      width: 100vw;
      height: 100vh;
      object-fit: cover;
      display: none;
      background: transparent;
    }}
  </style>
</head>
<body>
  <audio id="audio" autoplay playsinline></audio>
  {video_tags}
  <script>
    const TARGET_USER_ID = "{safe_user}";
    const MODE = "{safe_mode}";
    const audioEl = document.getElementById("audio");
    const videoEl = document.getElementById("video");
    const canvasEl = document.getElementById("chromaCanvas");
    const ctx = canvasEl ? canvasEl.getContext("2d", {{ willReadFrequently: true }}) : null;

    let pc = null;
    let clientId = "obs-" + Math.random().toString(36).slice(2, 10);
    let chromaRaf = null;

    function startChromaLoop() {{
      if (!videoEl || !canvasEl || !ctx) return;
      if (chromaRaf) cancelAnimationFrame(chromaRaf);
      const step = () => {{
        if (!videoEl.srcObject || videoEl.readyState < 2) {{
          chromaRaf = requestAnimationFrame(step);
          return;
        }}
        const w = videoEl.videoWidth || 1280;
        const h = videoEl.videoHeight || 720;
        if (canvasEl.width !== w || canvasEl.height !== h) {{
          canvasEl.width = w;
          canvasEl.height = h;
        }}
        ctx.drawImage(videoEl, 0, 0, w, h);
        // Auto-detect pure #00FF00 greenscreen corners -> render with real alpha channel in OBS!
        const tl = ctx.getImageData(2, 2, 1, 1).data;
        const tr = ctx.getImageData(w - 3, 2, 1, 1).data;
        const isGreen = (p) => p[1] > 180 && p[0] < 90 && p[2] < 90;
        if (isGreen(tl) || isGreen(tr)) {{
          canvasEl.style.display = "block";
          videoEl.style.display = "none";
          const frame = ctx.getImageData(0, 0, w, h);
          const d = frame.data;
          for (let i = 0; i < d.length; i += 4) {{
            const r = d[i], g = d[i + 1], b = d[i + 2];
            if (g > 130 && g > r * 1.35 && g > b * 1.35) {{
              d[i + 3] = 0;
            }}
          }}
          ctx.putImageData(frame, 0, 0);
        }} else {{
          canvasEl.style.display = "none";
          videoEl.style.display = "block";
        }}
        chromaRaf = requestAnimationFrame(step);
      }};
      chromaRaf = requestAnimationFrame(step);
    }}

    async function connectToTafelVoice() {{
      if (pc) {{
        try {{ pc.close(); }} catch {{}}
        pc = null;
      }}
      clientId = "obs-" + Math.random().toString(36).slice(2, 10);

      try {{
        await fetch("/obs/api/request", {{
          method: "POST",
          headers: {{ "Content-Type": "application/json" }},
          body: JSON.stringify({{ clientId, userId: TARGET_USER_ID, mode: MODE }}),
        }});

        let offerSdp = null;
        for (let i = 0; i < 16; i++) {{
          await new Promise((r) => setTimeout(r, 400));
          const res = await fetch("/obs/api/offer/" + encodeURIComponent(clientId));
          const data = await res.json();
          if (data && data.sdp) {{
            offerSdp = data.sdp;
            break;
          }}
        }}

        if (!offerSdp) {{
          setTimeout(connectToTafelVoice, 3000);
          return;
        }}

        pc = new RTCPeerConnection({{ iceServers: [] }});
        const audioStream = new MediaStream();
        const videoStream = new MediaStream();

        pc.ontrack = (ev) => {{
          if (ev.track.kind === "audio") {{
            audioStream.addTrack(ev.track);
            audioEl.srcObject = audioStream;
            audioEl.play().catch(() => {{}});
          }} else if (ev.track.kind === "video" && videoEl) {{
            videoStream.addTrack(ev.track);
            videoEl.srcObject = videoStream;
            videoEl.play().catch(() => {{}});
            startChromaLoop();
          }}
        }};

        pc.onconnectionstatechange = () => {{
          if (!pc) return;
          if (pc.connectionState === "disconnected" || pc.connectionState === "failed" || pc.connectionState === "closed") {{
            if (videoEl) {{
              videoEl.srcObject = null;
              videoEl.style.display = "none";
            }}
            if (canvasEl) canvasEl.style.display = "none";
            setTimeout(connectToTafelVoice, 2500);
          }}
        }};

        await pc.setRemoteDescription({{ type: "offer", sdp: offerSdp }});
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        await new Promise((resolve) => {{
          if (pc.iceGatheringState === "complete") return resolve();
          const timer = setTimeout(resolve, 400);
          pc.onicegatheringstatechange = () => {{
            if (pc.iceGatheringState === "complete") {{
              clearTimeout(timer);
              resolve();
            }}
          }};
        }});

        await fetch("/obs/api/answer", {{
          method: "POST",
          headers: {{ "Content-Type": "application/json" }},
          body: JSON.stringify({{ clientId, sdp: pc.localDescription.sdp }}),
        }});
      }} catch {{
        setTimeout(connectToTafelVoice, 3000);
      }}
    }}

    connectToTafelVoice();
  </script>
</body>
</html>"#,
        video_tags = if is_video {
            r#"<video id="video" autoplay playsinline muted></video><canvas id="chromaCanvas"></canvas>"#
        } else {
            ""
        }
    )
}
