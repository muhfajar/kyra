import type { T } from "./i18n";
import React, { useEffect, useRef, useState } from "react";
import { Animated, AppState, Platform, View } from "react-native";
import {
  Button,
  Label,
  Enter,
  ink,
  table,
  iris,
  lime,
  muted,
  paper,
} from "./ui";
import type { Card as PrivateCard } from "./local/engine";

export default function Card({
  round,
  me,
  t,
  motion,
  onConceal,
}: {
  round: number;
  me: { card: PrivateCard | null };
  onConceal?: () => void;
  t: T;
  motion: boolean;
}) {
  const [open, setOpen] = useState(false);
  const flip = useRef(new Animated.Value(1)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function hide() {
    clearTimeout(timer.current);
    timer.current = undefined;
    flip.stopAnimation();
    flip.setValue(1);
    setOpen(false);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") hide();
    });
    if (Platform.OS === "web") {
      window.addEventListener("blur", hide);
      window.addEventListener("offline", hide);
      document.addEventListener("visibilitychange", hide);
      window.addEventListener("pagehide", hide);
      window.addEventListener("keydown", key);
    }
    return () => {
      clearTimeout(timer.current);
      app.remove();
      if (Platform.OS === "web") {
        window.removeEventListener("blur", hide);
        window.removeEventListener("offline", hide);
        document.removeEventListener("visibilitychange", hide);
        window.removeEventListener("pagehide", hide);
        window.removeEventListener("keydown", key);
      }
    };
  }, []);
  useEffect(() => {
    if (!motion) hide();
  }, [motion]);
  function reveal() {
    if (timer.current) return;
    if (!motion) {
      setOpen(true);
      return;
    }
    Animated.timing(flip, {
      toValue: 0,
      duration: 120,
      useNativeDriver: false,
    }).start();
    timer.current = setTimeout(() => {
      timer.current = undefined;
      if (Platform.OS === "web" && document.hidden) {
        hide();
        return;
      }
      setOpen(true);
      Animated.timing(flip, {
        toValue: 1,
        duration: 100,
        useNativeDriver: false,
      }).start();
    }, 120);
  }
  const card = me.card;
  if (!card) return null;
  const role = {
    civilian: t("civilian"),
    undercover: "Undercover",
    mrWhite: "Mr. White",
  }[card.role];
  return (
    <View style={{ gap: 20 }}>
      <Label size={16} color={iris}>
        {t("privateCard", { number: round })}
      </Label>
      <Enter deal>
        <Animated.View
          style={{
            transform: [{ scaleX: flip }],
            alignSelf: "center",
            width: "83%",
            minHeight: 306,
            backgroundColor: open ? paper : "#7653CC",
            borderRadius: 28,
            borderColor: ink,
            borderWidth: 3,
            padding: 12,
            boxShadow: "0 6px 0 #110C21",
          }}
        >
          <View
            style={{
              flex: 1,
              borderRadius: 18,
              borderColor: open ? iris : "#CBB7FF",
              borderWidth: 2,
              justifyContent: "center",
              gap: 12,
              padding: 12,
            }}
          >
            {open ? (
              <>
                <View style={{ position: "absolute", top: 10, left: 14 }}>
                  <Label color="#6443B4" heading size={20}>
                    ✦
                  </Label>
                </View>
                <View style={{ position: "absolute", bottom: 10, right: 14 }}>
                  <Label color="#6443B4" heading size={20}>
                    ✦
                  </Label>
                </View>
                <Label color={ink} size={30} heading testID="role">
                  {role}
                </Label>
                <Label color={table}>
                  {card.word ? t("yourWord") : t("youHaveNoWordListenClosely")}
                </Label>
                {card.word && (
                  <Label
                    heading
                    size={32}
                    color="#52339F"
                    style={{
                      backgroundColor: "#EADFFF",
                      borderRadius: 14,
                      padding: 6,
                    }}
                    testID="word"
                  >
                    {card.word}
                  </Label>
                )}
              </>
            ) : (
              <>
                <Label size={22} color={lime}>
                  ✦
                </Label>
                <Label size={40} heading>
                  KYRA
                </Label>
                <Label size={72} heading>
                  ?
                </Label>
                <Label size={22} color={lime}>
                  ✦
                </Label>
              </>
            )}
          </View>
        </Animated.View>
      </Enter>
      <Label color={muted}>{t("keepYourCardSecret")}</Label>
      <Button
        testID={open ? "hide" : "reveal"}
        onPress={
          open
            ? () => {
                hide();
                onConceal?.();
              }
            : reveal
        }
      >
        {open
          ? onConceal
            ? t("hideAndPass")
            : t("hideCard")
          : t("revealMyCard")}
      </Button>
    </View>
  );
}
