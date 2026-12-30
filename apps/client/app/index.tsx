import { Categories, useCategories } from "../src/Categories";
import Peek from "../src/Peek";
import { categoryName, translator, type Key } from "../src/i18n";
import { PassPlay } from "../src/local/PassPlay";
import { History } from "../src/history/History";
import { preference } from "../src/history/store";
import { useShell } from "../src/useShell";
import { Controls, Table } from "../src/Table";
import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  Pressable,
  ScrollView,
  TextInput,
  View,
  useWindowDimensions,
  Platform,
} from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import {
  Button,
  Label,
  Deck,
  Enter,
  Felt,
  Motion,
  ink,
  table,
  iris,
  lime,
  melon,
  muted,
  mint,
  paper,
  row,
} from "../src/ui";
import {
  ApiError,
  command,
  post,
  subscribe,
  type Locale,
  type Pair,
  type Action,
} from "../src/api";

const messages: Record<string, Key> = {
  ROOM_BUSY: "busy",
  PLAYER_COUNT: "playerRange",
  RATE_LIMITED: "busy",
  TEMPORARILY_UNAVAILABLE: "busy",
  INVALID_PHASE: "errorInvalidPhase",
  INVALID_TARGET: "errorInvalidTarget",
  INVALID_CLUE: "errorInvalidClue",
  INVALID_GUESS: "errorInvalidGuess",
  ALREADY_ACTED: "errorAlreadyActed",
  FORBIDDEN: "errorForbidden",
  COPY: "errorCopy",
  ROOM_UNAVAILABLE: "errorRoomUnavailable",
  NAME_TAKEN: "errorNameTaken",
  ROOM_FULL: "errorRoomFull",
  GAME_STARTED: "errorGameStarted",
  STALE_REVISION: "errorStaleRevision",
  INVALID_INPUT: "errorInvalidInput",
  SESSION_EXPIRED: "errorSessionExpired",
  ROOM_EXPIRED: "errorRoomExpired",
};
export default function Game() {
  const { width, height } = useWindowDimensions();
  const { mode: screen } = useLocalSearchParams<{ mode?: string }>();
  const { online: connected, ready } = useShell();
  const [lang, setLang] = useState<Locale>(() => {
    try {
      const stored = preference.get();
      if (stored === "id" || stored === "en") return stored;
    } catch {}
    return Intl.DateTimeFormat().resolvedOptions().locale.startsWith("id")
      ? "id"
      : "en";
  });
  useEffect(() => {
    if (Platform.OS === "web") document.documentElement.lang = lang;
  }, [lang]);
  const t = translator(lang);
  const [motion, setMotion] = useState(false);
  const [name, setName] = useState(""),
    [code, setCode] = useState("");
  const [locale, setLocale] = useState<Locale>("id"),
    [white, setWhite] = useState(false);
  const categories = useCategories(locale);
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [err, setErr] = useState(""),
    [rid, setRid] = useState(""),
    [pair, setPair] = useState<Pair | null>(null);
  const [copied, setCopied] = useState(false);
  const [online, setOnline] = useState<number[]>([]);
  const [generation, reconnect] = useState(0);
  const [paused, pause] = useState(false);
  const leaving = useRef(false);
  const go = (screen?: string) => {
    setErr("");
    if (screen === "create") categories.set(null);
    router.setParams({ mode: screen || "" });
  };
  useEffect(() => {
    if (Platform.OS === "web") {
      const pref = window.matchMedia("(prefers-reduced-motion: reduce)");
      const change = () => setMotion(!pref.matches && !document.hidden);
      change();
      pref.addEventListener("change", change);
      document.addEventListener("visibilitychange", change);
      return () => {
        pref.removeEventListener("change", change);
        document.removeEventListener("visibilitychange", change);
      };
    }
    let reduced = true;
    const sync = () =>
      setMotion(!reduced && AppState.currentState === "active");
    const change = (value: boolean) => {
      reduced = value;
      sync();
    };
    const app = AppState.addEventListener("change", sync);
    const pref = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      change,
    );
    AccessibilityInfo.isReduceMotionEnabled()
      .then(change)
      .catch(() => change(true));
    return () => {
      app.remove();
      pref.remove();
    };
  }, []);
  useEffect(() => {
    if (!rid) return;
    pause(false);
    setOnline([]);
    return subscribe(
      rid,
      (p) => {
        if (!leaving.current) setPair(p);
      },
      (expired) => {
        if (leaving.current) return;
        setPair(null);
        setRid("");
        go();
        setErr(expired ? "SESSION_EXPIRED" : "ROOM_EXPIRED");
      },
      setOnline,
      () => pause(true),
    );
  }, [rid, generation]);
  async function act(action: Action) {
    if (lock.current || !pair) return false;
    lock.current = true;
    setBusy(true);
    setErr("");
    leaving.current = action.type === "leave";
    try {
      await command(pair, action);
      if (leaving.current) {
        setPair(null);
        setRid("");
        setCode("");
        go(pair.room.game ? "create" : undefined);
      }
      return true;
    } catch (e) {
      const code = e instanceof ApiError ? e.message : "NETWORK";
      setErr(code);
      if (
        leaving.current ||
        [
          "STALE_REVISION",
          "SESSION_EXPIRED",
          "ROOM_EXPIRED",
          "NETWORK",
        ].includes(code)
      ) {
        setPair(null);
        reconnect((n) => n + 1);
      }
      return false;
    } finally {
      leaving.current = false;
      lock.current = false;
      setBusy(false);
    }
  }
  async function submit(action: "create" | "join" | "start" | "resume") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      if (action === "start") {
        await post("rooms/" + rid + "/start", {
          expectedRevision: pair?.room.revision,
        });
        return;
      }
      const current = await post<{ roomId: string | null }>("sessions", {});
      let id = current.roomId;
      if (!id && action !== "resume") {
        const join = action === "join";
        const reply = await post<{ roomId: string }>(
          "rooms" + (join ? "/join" : ""),
          join
            ? { displayName: name, code }
            : {
                displayName: name,
                game: "undercover",
                wordLocale: locale,
                mrWhite: white,
                categories: categories.full ? undefined : categories.selected,
              },
        );
        id = reply.roomId;
      }
      if (id) {
        setRid(id);
        if (screen !== "room") go("room");
      } else {
        go();
        setErr("SESSION_EXPIRED");
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "NETWORK");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (screen === "room" && !rid) void submit("resume");
  }, [screen]);
  const { room, me } = pair ?? {};
  const host = room && room.hostSeat === me?.seat;
  const n = room?.members.length ?? 0;
  const join = screen === "join";
  const compact = width < 390;
  const problem = err && (
    <Enter key={err}>
      <View
        accessibilityLiveRegion="assertive"
        style={{
          padding: 14,
          backgroundColor: table,
          borderRadius: 18,
          borderLeftColor: melon,
          borderLeftWidth: 4,
        }}
      >
        <Label color={melon}>{t(messages[err] ?? "networkError")}</Label>
      </View>
    </Enter>
  );
  const field = {
    backgroundColor: ink,
    borderWidth: 2,
    borderColor: "#65548B",
    borderRadius: 16,
    paddingHorizontal: 16,
    minHeight: 56,
    color: paper,
    fontSize: 19,
    fontFamily: "Nunito",
  };
  const valid =
    !!name.trim() &&
    (join ? /^[A-HJ-NP-Z2-9]{6}$/.test(code) : categories.count > 0);
  const submitForm = () => {
    if (valid) void submit(join ? "join" : "create");
  };
  const subtitle = (text: string) => (
    <Label size={16} color={muted} style={{ textAlign: "left" }}>
      {text}
    </Label>
  );
  const title = (text: string) => (
    <Label size={compact ? 32 : 38} heading>
      {text}
    </Label>
  );
  const back = (
    <Button color={table} small onPress={() => go()}>
      {t("back")}
    </Button>
  );
  const play = { room: room!, me: me!, online, t, act, busy, problem };
  let content;
  if (rid || screen === "room") {
    if (!room || !me)
      content = (
        <View style={{ gap: 16 }}>
          <View style={{ width: 128, alignSelf: "center" }}>
            <Peek motion={motion && !paused} />
          </View>
          {title(paused ? t("connectionLost") : t("connecting"))}
          {paused && (
            <Button onPress={() => reconnect((n) => n + 1)}>
              {t("retry")}
            </Button>
          )}
          {problem}
          <Button
            color={table}
            onPress={() => {
              setPair(null);
              setRid("");
              go();
            }}
          >
            {t("home")}
          </Button>
        </View>
      );
    else if (room.game) content = <Table key={room.game.id} {...play} />;
    else
      content = (
        <View style={{ gap: 16 }}>
          <View style={{ ...row, justifyContent: "space-between" }}>
            {title(t("lobby"))}
            <Label heading size={23} color={lime} testID="count">
              {n} / 12
            </Label>
          </View>
          <View
            style={{
              ...row,
              backgroundColor: table,
              borderRadius: 22,
              padding: 14,
              flexWrap: "wrap",
            }}
          >
            <Label
              selectable
              testID="code"
              heading
              size={32}
              style={{ letterSpacing: 3 }}
            >
              {room.code}
            </Label>
            <Button
              small
              color={iris}
              onPress={async () => {
                try {
                  await navigator.clipboard.writeText(room.code);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                } catch {
                  setErr("COPY");
                }
              }}
            >
              {copied ? t("copied") : t("copy")}
            </Button>
          </View>
          <Label color={muted} size={16}>
            {room.settings.wordLocale === "id" ? "Bahasa Indonesia" : "English"}{" "}
            · Mr. White {room.settings.mrWhite ? t("on") : t("off")}
          </Label>
          <Label testID="lobby-categories" size={16} color={iris}>
            {room.settings.categories
              ?.map((id) => categoryName(t, id))
              .join(" · ") ?? t("categoryAll")}
          </Label>
          <View
            style={{ ...row, flexWrap: "wrap", justifyContent: "flex-start" }}
          >
            {room.members.map((m) => (
              <Enter
                key={m.seat}
                style={{ width: width < 360 ? "100%" : "48%" }}
              >
                <View
                  style={{
                    ...row,
                    backgroundColor: table,
                    borderWidth: 2,
                    borderColor: m.seat === me.seat ? iris : "transparent",
                    padding: 12,
                    borderRadius: 17,
                    justifyContent: "flex-start",
                  }}
                >
                  <Label color={[lime, iris, mint, melon][(m.seat - 1) % 4]}>
                    {m.seat === room.hostSeat
                      ? "★"
                      : ["◆", "●", "▲"][m.seat % 3]}
                  </Label>
                  <Label style={{ flex: 1, textAlign: "left" }}>
                    {m.displayName}
                  </Label>
                  <Label
                    size={14}
                    color={online.includes(m.seat) ? mint : muted}
                  >
                    {online.includes(m.seat) ? "●" : "○"}
                  </Label>
                </View>
              </Enter>
            ))}
          </View>
          {n < 6 && (
            <Label color={muted}>
              {n === 5 ? t("needPlayer") : t("needPlayers", { count: 6 - n })}
            </Label>
          )}
          {n === 12 && <Label color={melon}>{t("roomFull")}</Label>}
          {problem}
          {host ? (
            <Enter key={n >= 6 ? "ready" : "waiting"}>
              <Button
                testID="start"
                disabled={busy || n < 6}
                onPress={() => submit("start")}
              >
                {busy ? "…" : t("startGame")}
              </Button>
            </Enter>
          ) : (
            <Label color={lime}>
              {t("waitingHost", {
                name:
                  room.members.find((m) => m.seat === room.hostSeat)
                    ?.displayName ?? "",
              })}
            </Label>
          )}
          <Controls key={room.hostSeat} {...play} />
        </View>
      );
  } else if (screen === "local")
    content = <PassPlay t={t} lang={lang} exit={() => go()} />;
  else if (screen === "history")
    content = <History t={t} lang={lang} back={() => go()} />;
  else if (join || screen === "create") {
    content = (
      <View style={{ gap: 14 }}>
        {title(join ? t("joinARoom") : t("createARoom"))}
        <Label color={muted} size={15}>
          {t("sessionLifetime")}
        </Label>
        {subtitle(t("yourDisplayName"))}
        <TextInput
          testID="name"
          accessibilityLabel={t("displayName")}
          value={name}
          onChangeText={setName}
          placeholder={t("yourNickname")}
          placeholderTextColor={muted}
          maxLength={24}
          style={field}
          onSubmitEditing={submitForm}
        />
        {join ? (
          <>
            {subtitle(t("roomCode"))}
            <TextInput
              testID="room-code"
              accessibilityLabel={t("roomCode")}
              autoCapitalize="characters"
              autoCorrect={false}
              value={code}
              onChangeText={(s) => setCode(s.trim().toUpperCase())}
              placeholder="H7K4TW"
              placeholderTextColor={muted}
              style={[field, { letterSpacing: 4 }]}
              onSubmitEditing={submitForm}
            />
            {!!code &&
              !/^[A-HJ-NP-Z2-9]{6}$/.test(code) &&
              subtitle(t("useSixLettersOrDigitsExcluding"))}
          </>
        ) : (
          <>
            {subtitle(t("wordLanguage"))}
            <View style={row}>
              {(["id", "en"] as const).map((l) => (
                <View key={l} style={{ flex: 1 }}>
                  <Button
                    color={locale === l ? iris : table}
                    small
                    onPress={() => setLocale(l)}
                  >
                    {l === "id" ? "Indonesia" : "English"}
                  </Button>
                </View>
              ))}
            </View>
            <Categories options={categories} t={t} />
            <Pressable
              testID="white"
              accessibilityRole="switch"
              accessibilityState={{ checked: white }}
              aria-checked={white}
              onPress={() => setWhite(!white)}
              style={{
                ...row,
                padding: 16,
                backgroundColor: table,
                borderRadius: 18,
              }}
            >
              <View style={{ flex: 1 }}>
                <Label heading size={20} style={{ textAlign: "left" }}>
                  Mr. White
                </Label>
                {subtitle(t("onePlayerGetsNoWord"))}
              </View>
              <Label heading color={white ? lime : muted}>
                {white ? t("onLabel") : t("offLabel")}
              </Label>
            </Pressable>
            <Label color={muted}>{t("612Players")}</Label>
          </>
        )}
        {problem}
        <Button testID="submit" disabled={busy || !valid} onPress={submitForm}>
          {busy ? "…" : join ? t("joinRoom") : t("createRoom")}
        </Button>
        {back}
      </View>
    );
  } else if (screen === "help") {
    content = (
      <View style={{ gap: 20 }}>
        {title(t("howToPlay"))}
        <Label>{t("onOneDeviceChoosePassPlay")}</Label>
        <Label>{t("gather612FriendsCreateA")}</Label>
        <Label>{t("civiliansShareAWordUndercoverGets")}</Label>
        <Label color={lime}>{t("giveOneClueEachDiscussThen")}</Label>
        {back}
      </View>
    );
  } else {
    content = (
      <View style={{ alignItems: "center", gap: 12 }}>
        <Deck width={Math.min(width - 58, 320, Math.max(170, height * 0.31))} />
        <View style={{ height: 1 }} />
        <Label heading size={Math.min(53, width * 0.118)}>
          {t("whosBluffing")}
        </Label>
        <Label size={16} color={iris}>
          UNDERCOVER • {t("612PlayersLabel")}
        </Label>
        {problem}
        <View style={{ gap: 14, width: "100%", maxWidth: 370, marginTop: 15 }}>
          <Button
            disabled={!connected}
            testID="create"
            onPress={() => go("create")}
          >
            {t("createARoom")}
          </Button>
          <Button
            disabled={!connected}
            color={table}
            testID="join"
            onPress={() => go("join")}
          >
            {t("joinWithCode")}
          </Button>
          {!connected && (
            <Label color={muted} size={15}>
              {t("onlineRoomsNeedAConnection")}
            </Label>
          )}
          <Button testID="local" color={melon} onPress={() => go("local")}>
            {t("passPlay")}
          </Button>
          <Label
            testID={ready ? "ready" : "one-device"}
            size={15}
            color={ready ? mint : muted}
          >
            {ready ? t("oneDeviceReadyOffline") : t("oneDevicePlayLocally")}
          </Label>
          <Button
            testID="history"
            color={table}
            small
            onPress={() => go("history")}
          >
            {t("history")}
          </Button>
        </View>
      </View>
    );
  }
  return (
    <Motion.Provider value={motion}>
      <View style={{ flex: 1, backgroundColor: ink }}>
        <Felt />
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: compact ? 16 : 24,
            paddingTop: 20,
            paddingBottom: 32,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View
            style={{
              ...row,
              flexWrap: "wrap",
              alignSelf: "center",
              width: "100%",
              maxWidth: 1080,
              justifyContent: "space-between",
            }}
          >
            <Label heading color={lime} size={compact ? 25 : 31}>
              ✦ KYRA
            </Label>
            <View style={row}>
              {!screen && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => go("help")}
                  style={{ paddingVertical: 14 }}
                >
                  <Label size={15}>{t("howToPlay")}</Label>
                </Pressable>
              )}
              <Button
                color={table}
                testID="language"
                small
                onPress={() => {
                  const next = lang === "en" ? "id" : "en";
                  setLang(next);
                  try {
                    preference.set(next);
                  } catch {}
                }}
              >
                {lang.toUpperCase()}
              </Button>
            </View>
          </View>
          <View
            style={{
              flexGrow: 1,
              justifyContent: "center",
              alignSelf: "center",
              width: "100%",
              maxWidth: room ? (room.game ? 940 : 520) : 440,
              paddingVertical: 30,
            }}
          >
            {content}
          </View>
        </ScrollView>
      </View>
    </Motion.Provider>
  );
}
