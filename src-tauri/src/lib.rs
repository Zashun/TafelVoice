mod obs_server;

use obs_server::{start_obs_http_server, ObsServerState};
use tauri::State;

#[tauri::command]
fn get_app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "TafelVoice",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
    })
}

#[tauri::command]
fn get_obs_server_info(state: State<ObsServerState>) -> serde_json::Value {
    serde_json::json!({
        "running": state.running,
        "port": state.port,
        "baseUrl": format!("http://127.0.0.1:{}", state.port),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let obs_state = start_obs_http_server();

    tauri::Builder::default()
        .manage(obs_state)
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![get_app_info, get_obs_server_info])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
