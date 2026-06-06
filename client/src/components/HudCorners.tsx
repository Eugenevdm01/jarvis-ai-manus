interface Props {
  className?: string;
  size?: number;
  color?: string;
  animated?: boolean;
}

export default function HudCorners({ className = "", size = 20, color = "#00d4ff", animated = true }: Props) {
  const style = {
    borderColor: color,
    width: size,
    height: size,
  };

  return (
    <div className={`absolute inset-0 pointer-events-none ${className}`}>
      {/* Top-left */}
      <div
        className={`absolute top-0 left-0 border-t-2 border-l-2 ${animated ? "corner-blink" : ""}`}
        style={style}
      />
      {/* Top-right */}
      <div
        className={`absolute top-0 right-0 border-t-2 border-r-2 ${animated ? "corner-blink" : ""}`}
        style={{ ...style, animationDelay: "0.5s" }}
      />
      {/* Bottom-left */}
      <div
        className={`absolute bottom-0 left-0 border-b-2 border-l-2 ${animated ? "corner-blink" : ""}`}
        style={{ ...style, animationDelay: "1s" }}
      />
      {/* Bottom-right */}
      <div
        className={`absolute bottom-0 right-0 border-b-2 border-r-2 ${animated ? "corner-blink" : ""}`}
        style={{ ...style, animationDelay: "1.5s" }}
      />
    </div>
  );
}
