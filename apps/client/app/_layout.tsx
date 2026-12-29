import { Slot } from "expo-router";
import { useFonts } from "expo-font";
import { Fredoka_600SemiBold } from "@expo-google-fonts/fredoka/600SemiBold";
import { NunitoSans_700Bold } from "@expo-google-fonts/nunito-sans/700Bold";
import { View } from "react-native";
export default function Root() {
  const [ready, error] = useFonts({
    Fredoka: Fredoka_600SemiBold,
    Nunito: NunitoSans_700Bold,
  });
  return (
    <View style={{ flex: 1, backgroundColor: "#19152D" }}>
      {(ready || error) && <Slot />}
    </View>
  );
}
