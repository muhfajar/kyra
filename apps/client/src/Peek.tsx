import LottieView from "lottie-react-native";
export default function Peek({
  motion,
  name = "peek",
}: {
  motion: boolean;
  name?: "peek" | "tie" | "stars" | "pass";
}) {
  return (
    <LottieView
      key={String(motion)}
      source={
        {
          peek: require("../assets/peek.json"),
          pass: require("../assets/pass.json"),
          stars: require("../assets/stars.json"),
          tie: require("../assets/tie.json"),
        }[name]
      }
      autoPlay={motion}
      loop={false}
      style={{ width: "100%", aspectRatio: 4 / 3 }}
    />
  );
}
