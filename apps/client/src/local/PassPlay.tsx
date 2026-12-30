import { Categories, useCategories } from "../Categories";
import type { T } from "../i18n";
import React, { useState, useContext, useEffect, useRef } from "react";
import {
  View,
  Text,
  Platform,
  TextInput,
  Pressable,
  AppState,
  BackHandler,
  AccessibilityInfo,
  findNodeHandle,
  useWindowDimensions,
} from "react-native";
import {
  Button,
  Label,
  Enter,
  Motion,
  table,
  iris,
  lime,
  melon,
  mint,
  ink,
  paper,
  muted,
  row,
} from "../ui";
import Peek from "../Peek";
import Card from "../Card";
import { SaveResult } from "../history/History";
import { deal } from "./deal";
import {
  active,
  apply,
  clean,
  compare,
  selfView,
  type Command,
  type Role,
  type State,
} from "./engine";

type Props = { t: T; exit: () => void; lang: "en" | "id" };
type Match = {
  gameId: string;
  expiresAt: number;
  state: State;
  names: string[];
  wordLocale: "en" | "id";
  endedAt?: string;
};
const input = {
  fontSize: 17,
  fontFamily: "Nunito",
  borderRadius: 15,
  minHeight: 50,
  paddingHorizontal: 12,
  backgroundColor: ink,
  borderColor: "#78659E",
  borderWidth: 2,
  color: paper,
};
const panel = {
  borderRadius: 22,
  padding: 16,
  gap: 12,
  backgroundColor: table,
};
const center = { alignSelf: "center" as const };
function roleName(role: Role, t: T) {
  return role === "civilian"
    ? t("civilian")
    : role === "mrWhite"
      ? "Mr. White"
      : "Undercover";
}

function Title({ children }: { children: string }) {
  const ref = useRef<Text>(null);
  useEffect(() => {
    if (Platform.OS === "web") {
      const node = ref.current as unknown as HTMLElement;
      if (node) node.tabIndex = -1;
      node?.focus();
      node?.scrollIntoView({ block: "center" });
    } else {
      const handle = findNodeHandle(ref.current);
      if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
    }
  }, []);
  return (
    <Text
      ref={ref}
      accessibilityRole="header"
      style={{
        fontFamily: "Fredoka",
        fontSize: 30,
        color: paper,
        textAlign: "center",
      }}
    >
      {children}
    </Text>
  );
}
function Handoff({
  t,
  who,
  confirm,
}: {
  t: T;
  who: string;
  confirm: () => void;
}) {
  const motion = useContext(Motion);
  return (
    <View style={{ gap: 18 }} testID="handoff">
      <View style={{ width: 142, ...center }}>
        <Peek name="pass" motion={motion} />
      </View>
      <Label size={17} color={melon}>
        {t("passTheDevice")}
      </Label>
      <Title>{who}</Title>
      <Label color={muted}>{t("everyoneElseLookAway")}</Label>
      <Button color={melon} testID="confirm-seat" onPress={confirm}>
        {t("confirmSeat", { name: who })}
      </Button>
    </View>
  );
}

function Ballot({
  who,
  candidates,
  names,
  submit,
  t,
}: {
  who: string;
  candidates: number[];
  names: string[];
  submit: (target: number) => void;
  t: T;
}) {
  const [target, select] = useState(0);
  return (
    <View style={{ gap: 14 }}>
      <Title>{who}</Title>
      <Label color={muted}>{t("pickOnePlayerYourVoteIs")}</Label>
      <View style={{ ...row, flexWrap: "wrap" }}>
        {candidates.map((seat) => (
          <Pressable
            key={seat}
            testID={"pick-" + seat}
            accessibilityRole="button"
            accessibilityState={{ selected: target === seat }}
            onPress={() => select(seat)}
            style={{
              width: "47%",
              minHeight: 56,
              borderRadius: 16,
              padding: 10,
              justifyContent: "center",
              backgroundColor: target === seat ? iris : table,
              borderWidth: 2,
              borderColor: iris,
            }}
          >
            <Label heading color={target === seat ? ink : paper}>
              {target === seat ? "✓ " : ""}
              {names[seat - 1]}
            </Label>
          </Pressable>
        ))}
      </View>
      <Button testID="lock" disabled={!target} onPress={() => submit(target)}>
        {t("lockVote")}
      </Button>
    </View>
  );
}
function Guess({ t, submit }: { t: T; submit: (text?: string) => void }) {
  const [text, set] = useState("");
  const valid = !!clean(text, 64);
  const lock = () => {
    if (valid) submit(text);
  };
  return (
    <View style={{ gap: 16 }}>
      <Title>{t("oneLastGuess")}</Title>
      <Label color={muted}>{t("guessTheCivilianWord")}</Label>
      <TextInput
        testID="local-guess"
        style={input}
        secureTextEntry
        autoComplete="off"
        autoCorrect={false}
        spellCheck={false}
        accessibilityLabel={t("yourGuess")}
        value={text}
        onChangeText={set}
        maxLength={64}
        onSubmitEditing={lock}
      />
      <Button testID="local-guess-submit" disabled={!valid} onPress={lock}>
        {t("guess")}
      </Button>
      <Button testID="local-pass" color={table} onPress={() => submit()}>
        {t("pass")}
      </Button>
    </View>
  );
}

function Round({
  game,
  setGame,
  t,
  exit,
  restart,
}: {
  game: Match;
  setGame: (next: Match) => void;
  t: T;
  exit: () => void;
  restart: () => void;
}) {
  const [dealt, setDealt] = useState(0);
  const [confirmed, confirm] = useState(false);
  const [ask, askExit] = useState(false);
  const motion = useContext(Motion);
  const { names, wordLocale, state, gameId, endedAt } = game;
  const board = state.board;
  const { phase, round, ballot, winner, reveals } = board;
  const latest = reveals.at(-1);
  const seats = active(state);
  const dealing = dealt < names.length;
  const seat = dealing
    ? dealt + 1
    : ballot
      ? seats.find((s) => !selfView(state, s).hasVoted)
      : phase === "guess"
        ? latest?.seat
        : undefined;
  const who = seat ? names[seat - 1] : "";
  const privateTurn = seat !== undefined;
  const isTie = phase === "revote" && ballot?.cast === 0;
  const previous = useRef(false);
  useEffect(() => {
    const cover = () => confirm(false);
    const back = () => {
      previous.current = false;
      cover();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") cover();
    };
    const app = AppState.addEventListener("change", (s) => {
      if (s !== "active") cover();
    });
    const hardware = BackHandler.addEventListener("hardwareBackPress", () => {
      cover();
      if (!confirmed) askExit(true);
      return true;
    });
    if (Platform.OS === "web") {
      window.addEventListener("blur", cover);
      window.addEventListener("pagehide", cover);
      window.addEventListener("popstate", back);
      window.addEventListener("keydown", key);
      document.addEventListener("visibilitychange", cover);
    }
    return () => {
      app.remove();
      hardware.remove();
      if (Platform.OS === "web") {
        window.removeEventListener("blur", cover);
        window.removeEventListener("pagehide", cover);
        window.removeEventListener("popstate", back);
        window.removeEventListener("keydown", key);
        document.removeEventListener("visibilitychange", cover);
      }
    };
  }, [confirmed]);
  function take() {
    if (Platform.OS === "web" && !previous.current) {
      // One neutral entry absorbs Back. No game data goes into browser history.
      window.history.pushState(window.history.state, "", location.href);
      previous.current = true;
    }
    confirm(true);
  }
  function send(command: Command) {
    const result = apply(state, 1, command);
    if (!result.ok) return;
    confirm(false);
    setGame({
      ...game,
      state: result.state,
      endedAt: result.state.board.winner ? new Date().toISOString() : undefined,
    });
  }
  const tag = dealing
    ? t("cards")
    : ballot
      ? t("vote")
      : phase === "guess"
        ? "Mr. White"
        : t("roundLabel") + round;
  let body;
  if (ask)
    body = (
      <View style={{ gap: 16 }}>
        <Title>{t("endThisGame")}</Title>
        <Label>{t("thisGameCantBeRestored")}</Label>
        <Button testID="cancel-exit" onPress={() => askExit(false)}>
          {t("keepPlaying")}
        </Button>
        <Button testID="restart" color={iris} onPress={restart}>
          {t("startOver")}
        </Button>
        <Button testID="confirm-exit" color={melon} onPress={exit}>
          {t("exitGame")}
        </Button>
      </View>
    );
  else if (winner && endedAt)
    body = (
      <View style={{ gap: 16 }}>
        <View style={{ width: 170, ...center }}>
          <Peek name="stars" motion={motion} />
        </View>
        <Title>{roleName(winner, t) + t("wins")}</Title>
        <Label testID="local-result" color={mint}>
          {round} {round === 1 ? t("round") : t("rounds")} · {names.length}{" "}
          {t("players")}
        </Label>
        <SaveResult
          t={t}
          result={{
            schema: 1,
            gameId,
            game: "undercover",
            mode: "offline",
            endedAt,
            playerCount: names.length,
            rounds: round,
            winner,
            wordLocale,
          }}
        />
        <View style={panel}>
          <Label size={15} color={iris}>
            {t("revealedRoles")}
          </Label>
          {reveals.map((r) => (
            <Label key={r.seat}>
              {names[r.seat - 1]} · {roleName(r.role, t)}
            </Label>
          ))}
        </View>
        <Button testID="again" onPress={restart}>
          {t("playAgain")}
        </Button>
        <Button testID="local-home" color={table} onPress={exit}>
          {t("home")}
        </Button>
      </View>
    );
  else if (seat !== undefined) {
    if (!confirmed)
      body = (
        <View style={{ gap: 14 }}>
          {isTie && (
            <View style={panel}>
              <View style={{ width: 86, ...center }}>
                <Peek name="tie" motion={motion} />
              </View>
              <Label color={lime}>{t("itsATieVoteAgain")}</Label>
            </View>
          )}
          {phase === "guess" && (
            <Label color={melon} heading size={23}>
              {who} · Mr. White
            </Label>
          )}
          <Handoff key={phase + seat} who={who} confirm={take} t={t} />
        </View>
      );
    else if (dealing)
      body = (
        <Card
          round={round}
          me={selfView(state, seat)}
          motion={motion}
          t={t}
          onConceal={() => {
            confirm(false);
            setDealt(dealt + 1);
          }}
        />
      );
    else if (ballot)
      body = (
        <Ballot
          key={seat}
          who={who}
          names={names}
          t={t}
          candidates={ballot.candidates.filter((s) => s !== seat)}
          submit={(target) => send({ kind: "vote", target, actor: seat })}
        />
      );
    else
      body = (
        <Guess
          t={t}
          submit={(text) =>
            send(
              text
                ? { kind: "guess", actor: seat, text }
                : { kind: "passGuess", actor: seat },
            )
          }
        />
      );
  } else
    body = (
      <View style={{ gap: 14 }}>
        {latest && (
          <Enter key={latest.seat}>
            <View style={{ ...panel, backgroundColor: melon }}>
              <Label color={ink} heading size={20} testID="revealed">
                {names[latest.seat - 1]} · {roleName(latest.role, t)}
              </Label>
            </View>
          </Enter>
        )}
        {round > 1 && latest?.round !== round - 1 && (
          <Label color={lime}>{t("secondTieEveryoneStays")}</Label>
        )}
        {board.turnSeat !== null ? (
          <View style={{ gap: 14 }}>
            <Title key={board.turnSeat}>{names[board.turnSeat - 1]}</Title>
            <Label>{t("giveOneClueOutLoud")}</Label>
            <Button
              testID="spoken"
              onPress={() =>
                send({ kind: "clue", text: "✓", actor: board.turnSeat! })
              }
            >
              {t("clueGiven")}
            </Button>
          </View>
        ) : (
          <>
            <Title>{t("talkItOut")}</Title>
            <Label>{t("whoSoundsSuspiciousOpenVotingWhen")}</Label>
            <Button
              testID="open-vote"
              onPress={() => send({ kind: "advance", actor: 1 })}
            >
              {t("openVoting")}
            </Button>
          </>
        )}
        <View style={panel}>
          {seats.map((s) => (
            <View key={s} style={{ ...row, justifyContent: "space-between" }}>
              <Label
                color={s === board.turnSeat ? lime : paper}
                style={{ textAlign: "left", flex: 1 }}
              >
                {names[s - 1]}
              </Label>
              {board.clues.some((c) => c.seat === s) ? (
                <Enter>
                  <Label color={mint}>✓</Label>
                </Enter>
              ) : (
                <Label color={iris}>{s === board.turnSeat ? "◀" : "···"}</Label>
              )}
            </View>
          ))}
        </View>
      </View>
    );
  return (
    <View style={{ gap: 16 }}>
      {!ask && !winner && (
        <Label size={15} color={melon}>
          {t("passPlay")} · {tag}{" "}
          {dealing
            ? dealt + 1 + " / " + names.length
            : ballot
              ? ballot.cast + 1 + " / " + seats.length
              : ""}
        </Label>
      )}
      {body}
      {!ask && !winner && (
        <Button
          small
          color={table}
          testID="exit"
          onPress={() => {
            confirm(false);
            askExit(true);
          }}
        >
          {confirmed && privateTurn ? t("hideAndPause") : t("pause")}
        </Button>
      )}
    </View>
  );
}

export function PassPlay({ t, exit, lang }: Props) {
  const [names, setNames] = useState<string[]>(() =>
    Array.from({ length: 6 }, () => ""),
  );
  const [locale, setLocale] = useState(lang);
  const categories = useCategories(locale);
  const [white, setWhite] = useState(false);
  const [match, setMatch] = useState<Match | null>(null);
  const [error, setError] = useState(false);
  const [expired, setExpired] = useState(false);
  const deadline = match?.expiresAt;
  useEffect(() => {
    if (!deadline) return;
    function clearGame() {
      setMatch(null);
      setNames(Array.from({ length: 6 }, () => ""));
      setExpired(true);
    }
    const check = () => {
      if (Date.now() >= deadline!) clearGame();
    };
    const timeout = setTimeout(clearGame, Math.max(0, deadline - Date.now()));
    const app = AppState.addEventListener("change", check);
    if (Platform.OS === "web")
      document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timeout);
      app.remove();
      if (Platform.OS === "web")
        document.removeEventListener("visibilitychange", check);
    };
  }, [deadline]);
  const narrow = useWindowDimensions().width < 370;
  if (match)
    return (
      <Round
        game={match}
        setGame={setMatch}
        t={t}
        exit={exit}
        restart={() => setMatch(null)}
      />
    );
  const aliases = names.map((s, i) =>
    s === "" ? t("player") + (i + 1) : clean(s.trim(), 24),
  );
  const valid =
    aliases.every(Boolean) &&
    new Set(aliases.map(compare)).size === names.length;
  function start() {
    if (!valid || !categories.count) return;
    try {
      setExpired(false);
      setMatch({
        expiresAt: Date.now() + 86400000,
        ...deal(names.length, locale, white, categories.selected),
        names: aliases,
        wordLocale: locale,
      });
    } catch {
      setError(true);
    }
  }
  return (
    <View style={{ gap: 14 }}>
      <Title>{t("passPlay")}</Title>
      {expired && (
        <Label color={melon} testID="local-expired">
          {t("localExpired")}
        </Label>
      )}
      <Label color={muted}>{t("oneDevice612Players")}</Label>
      <View style={panel}>
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Button
            testID="remove"
            accessibilityLabel={t("removePlayer")}
            color={iris}
            small
            disabled={names.length === 6}
            onPress={() => setNames(names.slice(0, -1))}
          >
            −
          </Button>
          <Label heading size={22}>
            {names.length} {t("players")}
          </Label>
          <Button
            testID="add"
            accessibilityLabel={t("addPlayer")}
            color={iris}
            small
            disabled={names.length === 12}
            onPress={() => setNames([...names, ""])}
          >
            +
          </Button>
        </View>
        <View style={{ ...row, flexWrap: "wrap" }}>
          {names.map((n, i) => (
            <TextInput
              key={i}
              style={[input, { width: narrow ? "100%" : "48%" }]}
              maxLength={24}
              autoComplete="off"
              autoCorrect={false}
              placeholderTextColor={muted}
              placeholder={t("player") + (i + 1)}
              accessibilityLabel={t("player") + (i + 1)}
              testID={"alias-" + (i + 1)}
              value={n}
              onChangeText={(text) =>
                setNames(names.map((other, j) => (i === j ? text : other)))
              }
            />
          ))}
        </View>
        {!valid && <Label color={melon}>{t("useADifferentNameForEach")}</Label>}
      </View>
      <Label color={iris}>{t("wordLanguage")}</Label>
      <View style={row}>
        {(["en", "id"] as const).map((l) => (
          <View key={l} style={{ flex: 1 }}>
            <Button
              testID={"pack-" + l}
              small
              color={l === locale ? iris : table}
              onPress={() => setLocale(l)}
            >
              {l === "id" ? "Indonesia" : "English"}
            </Button>
          </View>
        ))}
      </View>
      <Categories options={categories} t={t} />
      <Pressable
        testID="local-white"
        accessibilityRole="switch"
        accessibilityState={{ checked: white }}
        aria-checked={white}
        style={{ ...row, ...panel, justifyContent: "space-between" }}
        onPress={() => setWhite(!white)}
      >
        <Label heading size={20}>
          Mr. White
        </Label>
        <Label color={white ? lime : muted}>
          {white ? t("onLabel") : t("offLabel")}
        </Label>
      </Pressable>
      <Label color={muted} size={15}>
        {t("lookAwayDuringPrivateTurnsReloading")}
      </Label>
      {error && (
        <Label color={melon}>{t("secureRandomDealUnavailableTryAgain")}</Label>
      )}
      <Button
        disabled={!valid || !categories.count}
        color={melon}
        testID="deal"
        onPress={start}
      >
        {t("dealCards")}
      </Button>
      <Button color={table} testID="local-back" small onPress={exit}>
        {t("back")}
      </Button>
    </View>
  );
}
