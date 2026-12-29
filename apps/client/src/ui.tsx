import React, { createContext, useContext, useEffect, useRef } from "react";
import {
  Animated,
  Text,
  View,
  Pressable,
  StyleSheet,
  Platform,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import Peek from "./Peek";
export const ink = "#19152D",
  table = "#30264F",
  paper = "#FFF9E9",
  lime = "#E1FF66",
  iris = "#BBA5FF",
  melon = "#FF937E",
  muted = "#C6BEDF",
  mint = "#68E5C0";
export const Motion = createContext(false);
export function Label({
  children,
  size = 17,
  color = paper,
  style,
  heading = false,
  testID,
  selectable = false,
}: {
  children: React.ReactNode;
  size?: number;
  color?: string;
  style?: TextStyle;
  heading?: boolean;
  testID?: string;
  selectable?: boolean;
}) {
  return (
    <Text
      selectable={selectable}
      testID={testID}
      style={[
        {
          fontFamily: heading ? "Fredoka" : "Nunito",
          fontSize: size,
          lineHeight: Math.round(size * 1.27),
          color,
          textAlign: "center",
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
export const row: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: 10,
};
export function Button({
  children,
  onPress,
  color = lime,
  disabled = false,
  small = false,
  accessibilityLabel,
  testID,
}: {
  children: React.ReactNode;
  onPress: () => void;
  color?: string;
  disabled?: boolean;
  small?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const motion = useContext(Motion);
  const y = useRef(new Animated.Value(0)).current;
  const move = (toValue: number) =>
    Animated.timing(y, {
      toValue,
      duration: motion ? (toValue ? 70 : 110) : 0,
      useNativeDriver: false,
    }).start();
  const outline = color === table;
  return (
    <View
      style={{
        borderRadius: small ? 15 : 20,
        backgroundColor: outline
          ? "#110C21"
          : color === lime
            ? "#94AF24"
            : color === melon
              ? "#B74B47"
              : "#7763B1",
        paddingBottom: small ? 3 : 5,
        opacity: disabled ? 0.52 : 1,
      }}
    >
      <Animated.View style={{ transform: [{ translateY: y }] }}>
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          disabled={disabled}
          onPressIn={() => move(3)}
          onPressOut={() => move(0)}
          onPress={onPress}
          style={({ pressed }) => ({
            ...row,
            paddingHorizontal: small ? 14 : 18,
            paddingVertical: 8,
            minHeight: small ? 48 : 58,
            minWidth: 48,
            backgroundColor: color,
            borderWidth: outline ? 2 : 0,
            borderColor: iris,
            borderRadius: small ? 15 : 20,
            opacity: pressed ? 0.92 : 1,
          })}
        >
          <Label
            heading
            size={small ? 17 : 21}
            style={{ flexShrink: 1 }}
            color={outline ? paper : ink}
          >
            {children}
          </Label>
        </Pressable>
      </Animated.View>
    </View>
  );
}
export function Enter({
  children,
  deal = false,
  style,
}: {
  children: React.ReactNode;
  deal?: boolean;
  style?: ViewStyle;
}) {
  const active = useContext(Motion);
  const progress = useRef(new Animated.Value(active ? 0 : 1)).current;
  useEffect(() => {
    if (!active) {
      progress.setValue(1);
      return;
    }
    const a = Animated.timing(progress, {
      toValue: 1,
      duration: deal ? 280 : 240,
      useNativeDriver: Platform.OS !== "web",
    });
    a.start();
    return () => a.stop();
  }, [active]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: deal
            ? [
                {
                  translateY: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [24, 0],
                  }),
                },
                {
                  rotate: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: ["-4deg", "0deg"],
                  }),
                },
              ]
            : [
                {
                  scale: progress.interpolate({
                    inputRange: [0, 0.68, 1],
                    outputRange: [0.92, 1.04, 1],
                  }),
                },
              ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
export function Felt() {
  return (
    <View
      pointerEvents="none"
      aria-hidden
      style={[
        StyleSheet.absoluteFill,
        { overflow: "hidden", backgroundColor: ink },
        Platform.OS === "web"
          ? ({
              backgroundImage:
                "radial-gradient(ellipse at 50% 37%, #50347F 0%, #291E49 44%, #19152D 80%)",
            } as ViewStyle)
          : {},
      ]}
    >
      {Array.from({ length: 51 }, (_, i) => (
        <View
          key={i}
          style={{
            position: "absolute",
            left: (((i * 37) % 99) + "%") as any,
            top: (((i * i * 7 + i * 13) % 99) + "%") as any,
            opacity: i % 4 ? 0.13 : 0.36,
          }}
        >
          <Label color={i % 3 ? iris : lime} size={i % 5 ? 12 : 23}>
            {i % 4 ? "◆" : "✦"}
          </Label>
        </View>
      ))}
    </View>
  );
}
export function Deck({ width }: { width: number }) {
  const motion = useContext(Motion);
  return (
    <View
      aria-hidden
      style={{
        width,
        height: width * 0.62,
        alignSelf: "center",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {[-1, 1, 0].map((side) => (
        <View
          key={side}
          style={{
            position: "absolute",
            width: "40%",
            height: "90%",
            top: side ? "11%" : "2%",
            transform: [
              { translateX: side * width * 0.25 },
              { rotate: side * 21 + "deg" },
            ],
            borderRadius: width * 0.055,
            borderWidth: 4,
            borderColor: ink,
            backgroundColor: side < 0 ? melon : side ? lime : "#7653CC",
            padding: 6,
            boxShadow: "0 6px 0 #19152D",
          }}
        >
          <View
            style={{
              flex: 1,
              justifyContent: "center",
              borderRadius: width * 0.035,
              borderWidth: 2,
              borderColor: side ? ink : "#CCB9FF",
            }}
          >
            {side ? (
              <Label
                heading
                color={ink}
                style={{ transform: [{ translateX: side * width * 0.045 }] }}
                size={width * 0.15}
              >
                ?
              </Label>
            ) : (
              <Peek motion={motion} />
            )}
            {[-1, 1].map((n) => (
              <View
                key={n}
                style={{
                  position: "absolute",
                  ...(n < 0 ? { top: 2, left: 6 } : { bottom: 2, right: 6 }),
                }}
              >
                <Label size={width * 0.055} color={side ? ink : paper}>
                  ✦
                </Label>
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
