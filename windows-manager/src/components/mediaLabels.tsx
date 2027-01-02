import { Image as ImageIcon, Film, Globe2 } from "lucide-react";
export const colors = ["#24a98d", "#4e8cdd", "#b882d8", "#d39446", "#e17283", "#7c9c51"];
export const assetIcon = (kind: string, size = 18) =>
  kind === "image" ? (
    <ImageIcon size={size} />
  ) : kind === "video" ? (
    <Film size={size} />
  ) : (
    <Globe2 size={size} />
  );
export const prettyTime = (s: string) =>
  s === "indefinite"
    ? "持续显示"
    : s === "media" || !s
      ? "完整播放"
      : /^\d+(\.\d+)?s$/.test(s)
        ? s.replace("s", " 秒")
        : s;
