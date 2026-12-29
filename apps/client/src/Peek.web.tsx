import { useEffect, useRef, useState } from "react";

export default function Peek({
  motion,
  name = "peek",
}: {
  motion: boolean;
  name?: "peek" | "tie" | "stars" | "pass";
}) {
  const art = {
    peek: require("../assets/peek.json"),
    pass: require("../assets/pass.json"),
    stars: require("../assets/stars.json"),
    tie: require("../assets/tie.json"),
  }[name];
  const el = useRef<HTMLDivElement>(null);
  const [shown, set] = useState(false);
  useEffect(() => {
    const node = el.current;
    if (!node || !motion) return;
    delete node.dataset.settled;
    let cancelled = false;
    let player: import("lottie-web").AnimationItem | undefined;
    import("lottie-web")
      .then(({ default: lottie }) => {
        if (cancelled) return;
        player = lottie.loadAnimation({
          container: node,
          animationData: JSON.parse(JSON.stringify(art)),
          renderer: "svg",
          loop: false,
          autoplay: true,
        });
        player.addEventListener("complete", () => {
          node.dataset.settled = "true";
        });
        player.addEventListener("DOMLoaded", () => set(true));
        player.addEventListener("data_failed", () => set(false));
      })
      .catch(() => set(false));
    return () => {
      cancelled = true;
      player?.destroy();
      set(false);
    };
  }, [motion, name]);
  return (
    <div
      aria-hidden
      style={{
        width: "100%",
        aspectRatio: "4 / 3",
        position: "relative",
        pointerEvents: "none",
      }}
    >
      <div
        data-testid={name}
        ref={el}
        style={{ position: "absolute", inset: 0 }}
      />
      {!shown && name === "peek" && (
        <img
          alt=""
          src="/peek.svg"
          style={{ width: "100%", position: "relative" }}
        />
      )}
      {!shown && name !== "peek" && (
        <div style={{ fontSize: 56, color: "#E1FF66", textAlign: "center" }}>
          {name === "stars" ? "✦" : name === "pass" ? "➜" : "◆ ◆"}
        </div>
      )}
    </div>
  );
}
