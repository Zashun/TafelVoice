import { getInitials } from "../types/social";

interface AvatarProps {
  name: string;
  color?: string | null;
  imageUrl?: string | null;
  sizeClass?: string;
  textClass?: string;
  roundedClass?: string;
  className?: string;
}

export function Avatar({
  name,
  color = "#6366f1",
  imageUrl,
  sizeClass = "h-8 w-8",
  textClass = "text-xs",
  roundedClass = "rounded-full",
  className = "",
}: AvatarProps) {
  if (imageUrl) {
    return (
      <img
        src={imageUrl}
        alt={name}
        className={`${sizeClass} ${roundedClass} shrink-0 object-cover ${className}`}
      />
    );
  }

  return (
    <div
      className={`flex ${sizeClass} ${roundedClass} shrink-0 items-center justify-center font-bold text-white ${textClass} ${className}`}
      style={{ backgroundColor: color || "#6366f1" }}
    >
      {getInitials(name)}
    </div>
  );
}
