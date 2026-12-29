import type { T } from "./i18n";
import { SaveResult } from "./history/History";
import React, { useContext, useEffect, useRef, useState } from "react";
import {
  TextInput,
  View,
  Pressable,
  Animated,
  Platform,
  useWindowDimensions,
} from "react-native";
import {
  Button,
  Label,
  Enter,
  Motion,
  ink,
  iris,
  table,
  melon,
  mint,
  muted,
  lime,
  paper,
  row,
} from "./ui";
import Card from "./Card";
import Peek from "./Peek";
import type { Action, Pair, Role } from "./api";

type Props = Pair & {
  t: T;
  busy: boolean;
  online: number[];
  act: (a: Action) => Promise<boolean>;
  problem: React.ReactNode;
};
const box = { backgroundColor: table, borderRadius: 22, padding: 16, gap: 12 };
export function Controls({ room, me, online, t, act, busy }: Props) {
  const [picker, show] = useState(false);
  const [target, select] = useState(0);
  const canLeave = !room.game || room.game.phase === "finished";
  const host = room.hostSeat === me.seat;
  const options = room.members.filter(
    (m) => m.seat !== me.seat && online.includes(m.seat),
  );
  const selected = options.find((m) => m.seat === target);
  return (
    <View style={{ gap: 12 }}>
      {host && options.length > 0 && room.game?.phase !== "finished" && (
        <>
          <Button
            testID="transfer"
            small
            color={table}
            onPress={() => {
              show(!picker);
              select(0);
            }}
          >
            {picker ? t("cancel") : t("transferHost")}
          </Button>
          {picker && (
            <View style={box}>
              {options.map((m) => (
                <Button
                  testID={"host-" + m.seat}
                  key={m.seat}
                  small
                  color={m.seat === target ? iris : table}
                  onPress={() => select(m.seat)}
                >
                  {m.displayName}
                </Button>
              ))}
              {selected && (
                <Button
                  disabled={busy}
                  testID="confirm-transfer"
                  onPress={async () => {
                    if (await act({ type: "transfer", targetSeat: target }))
                      show(false);
                  }}
                >
                  {t("makeHost") + selected.displayName}
                </Button>
              )}
            </View>
          )}
        </>
      )}
      {canLeave && (
        <Button
          testID="leave"
          color={room.game ? lime : table}
          disabled={busy}
          onPress={() => act({ type: "leave" })}
        >
          {room.game ? t("newRoom") : t("leaveRoom")}
        </Button>
      )}
    </View>
  );
}

function Progress({ ratio }: { ratio: number }) {
  const motion = useContext(Motion);
  const progress = useRef(new Animated.Value(ratio)).current;
  useEffect(() => {
    const a = Animated.timing(progress, {
      toValue: ratio,
      duration: motion ? 180 : 0,
      useNativeDriver: false,
    });
    a.start();
    return () => a.stop();
  }, [ratio, motion]);
  return (
    <View
      style={{
        height: 10,
        borderRadius: 6,
        backgroundColor: ink,
        overflow: "hidden",
      }}
    >
      <Animated.View
        style={{
          height: 10,
          backgroundColor: mint,
          width: progress.interpolate({
            inputRange: [0, 1],
            outputRange: ["0%", "100%"],
          }),
        }}
      />
    </View>
  );
}

function Entry({ guess = false, act, t, busy }: Props & { guess?: boolean }) {
  const [text, set] = useState("");
  const label = guess ? t("guessTheCivilianWord") : t("giveOneClue");
  const submit = async () => {
    if (!text.trim() || busy) return;
    const value = text;
    if (guess) set("");
    if (await act({ type: guess ? "guess" : "clue", text: value })) set("");
  };
  useEffect(() => {
    if (!guess || Platform.OS !== "web") return;
    const clear = () => set("");
    window.addEventListener("blur", clear);
    return () => window.removeEventListener("blur", clear);
  }, [guess]);
  return (
    <View style={box}>
      <TextInput
        accessibilityLabel={label}
        testID={guess ? "guess-text" : "clue-text"}
        value={text}
        placeholder={label}
        placeholderTextColor={muted}
        autoComplete="off"
        autoCorrect={false}
        spellCheck={false}
        secureTextEntry={guess}
        maxLength={guess ? 64 : 80}
        onChangeText={set}
        onSubmitEditing={submit}
        style={{
          backgroundColor: ink,
          borderRadius: 14,
          fontFamily: "Nunito",
          fontSize: 20,
          color: paper,
          minHeight: 54,
          paddingHorizontal: 14,
        }}
      />
      <Button
        testID={guess ? "guess" : "clue"}
        disabled={!text.trim() || busy}
        onPress={submit}
      >
        {guess ? t("guess") : t("sendClue")}
      </Button>
      {guess && (
        <Button
          disabled={busy}
          testID="pass"
          color={table}
          onPress={() => {
            set("");
            act({ type: "passGuess" });
          }}
        >
          {t("pass")}
        </Button>
      )}
    </View>
  );
}

function Vote({ room, me, busy, t, act }: Props) {
  const [choice, select] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const clear = () => select(0);
    window.addEventListener("blur", clear);
    return () => window.removeEventListener("blur", clear);
  }, []);
  const ballot = room.game!.ballot!;
  const options = room.members.filter(
    (m) => m.seat !== me.seat && ballot.candidates.includes(m.seat),
  );
  const active = room.members.some((m) => m.seat === me.seat && m.active);
  return (
    <View style={box}>
      <Label color={mint} testID="vote-count">
        {ballot.cast} / {ballot.required} {t("votesIn")}
      </Label>
      <Progress ratio={ballot.cast / ballot.required} />
      {me.hasVoted ? (
        <Enter>
          <Label color={mint} testID="voted">
            {t("voteLocked")}
          </Label>
        </Enter>
      ) : (
        active && (
          <>
            <View style={{ ...row, flexWrap: "wrap" }}>
              {options.map((m) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: choice === m.seat }}
                  key={m.seat}
                  testID={"vote-" + m.seat}
                  disabled={busy}
                  onPress={() => select(m.seat)}
                  style={{
                    width: "47%",
                    padding: 12,
                    minHeight: 52,
                    borderRadius: 14,
                    backgroundColor: m.seat === choice ? iris : ink,
                    justifyContent: "center",
                  }}
                >
                  <Label color={choice === m.seat ? ink : paper}>
                    {choice === m.seat ? "✓ " : ""}
                    {m.displayName}
                  </Label>
                </Pressable>
              ))}
            </View>
            <Button
              disabled={busy || !choice}
              testID="lock-vote"
              onPress={() => {
                act({ type: "vote", targetSeat: choice });
                select(0);
              }}
            >
              {t("lockVote")}
            </Button>
          </>
        )
      )}
    </View>
  );
}

export function Table(props: Props) {
  const { room, me, t, act, busy, problem, online } = props;
  const g = room.game!;
  const motion = useContext(Motion);
  const [showCard, show] = useState(
    g.phase === "clues" && g.round === 1 && g.clues.length === 0 && !!me.card,
  );
  const label = (seat: number) =>
    room.members.find((m) => m.seat === seat)?.displayName ?? "#" + seat;
  const role = (r: Role) =>
    ({
      civilian: t("civilian"),
      undercover: "Undercover",
      mrWhite: "Mr. White",
    })[r];
  const mine = g.turnSeat === me.seat,
    host = me.seat === room.hostSeat;
  const live = room.members.filter((m) => m.active);
  const playing = live.some((m) => m.seat === me.seat);
  const finish = g.phase === "finished";
  const wide = useWindowDimensions().width >= 960 && !finish;
  const last = g.reveals.at(-1);
  const tied =
    g.phase === "clues" && g.round > 1 && last?.round !== g.round - 1;
  const headline = {
    clues: mine
      ? t("yourTurn")
      : t("seatTurn", { name: label(g.turnSeat ?? 0) }),
    discussion: t("talkItOut"),
    vote: t("whosBluffing"),
    revote: t("itsATie"),
    guess: t("oneLastGuess"),
    finished: g.winner ? role(g.winner) + t("wins") : "",
  }[g.phase];
  if (showCard && me.card)
    return (
      <View
        style={{ gap: 12, alignSelf: "center", width: "100%", maxWidth: 420 }}
      >
        <Card round={g.round} me={me} t={t} motion={motion} />
        <Button color={table} testID="table" onPress={() => show(false)}>
          {t("backToTable")}
        </Button>
      </View>
    );
  return (
    <View
      style={{
        gap: wide ? 32 : 16,
        flexDirection: wide ? "row-reverse" : "column",
        alignItems: wide ? "center" : "stretch",
        alignSelf: "center",
        width: "100%",
        maxWidth: wide ? 900 : 460,
      }}
    >
      <View style={{ gap: 16, flex: wide ? 1 : undefined }}>
        <View
          style={{
            ...row,
            justifyContent: finish ? "center" : "space-between",
            flexWrap: "wrap",
          }}
        >
          <Label size={15} color={iris}>
            {finish ? t("gameOver") : t("roundHeading", { round: g.round })}{" "}
            {!finish && " · " + live.length + " " + t("active")}
          </Label>
          {me.card && (
            <Button
              color={table}
              small
              testID="my-card"
              onPress={() => show(true)}
            >
              {t("myCard")}
            </Button>
          )}
        </View>
        {(finish || g.phase === "revote") && (
          <View style={{ width: finish ? 160 : 100, alignSelf: "center" }}>
            <Peek name={finish ? "stars" : "tie"} motion={motion} />
          </View>
        )}
        <Label heading size={34} testID="phase">
          {headline}
        </Label>
        {finish && (
          <>
            <SaveResult
              t={t}
              result={{
                schema: 1,
                gameId: g.id,
                game: "undercover",
                mode: "online",
                endedAt: new Date(g.endedAt!).toISOString(),
                playerCount: room.members.length,
                rounds: g.round,
                winner: g.winner!,
                wordLocale: room.settings.wordLocale,
              }}
            />
            <Label color={mint} testID="result">
              {g.round} {t(g.round === 1 ? "round" : "rounds")} ·{" "}
              {room.members.length} {t("players")}
            </Label>
          </>
        )}
        {!finish && !playing && !me.canGuess && (
          <Label color={iris} testID="spectating">
            {t("spectating")}
          </Label>
        )}
        {tied && <Label color={melon}>{t("secondTieEveryoneStays")}</Label>}
        {last && !finish && (
          <Enter key={last.round}>
            <View style={{ ...box, backgroundColor: melon, padding: 10 }}>
              <Label heading color={ink} size={19} testID="elimination">
                {label(last.seat)} · {role(last.role)}
              </Label>
            </View>
          </Enter>
        )}
        {problem}
        {g.phase === "clues" && mine && <Entry {...props} />}
        {g.phase === "discussion" &&
          (host ? (
            <Button
              testID="advance"
              disabled={busy}
              onPress={() => act({ type: "advance" })}
            >
              {t("openVoting")}
            </Button>
          ) : (
            <Label color={lime}>{t("waitingForHost")}</Label>
          ))}
        {g.ballot && <Vote {...props} key={g.round + g.phase} />}
        {g.phase === "guess" &&
          (me.canGuess ? (
            <Entry {...props} guess />
          ) : (
            <Label color={lime}>{t("waitingForMrWhite")}</Label>
          ))}
        {finish && (
          <View style={box}>
            <Label size={15} color={iris}>
              {t("revealedRoles")}
            </Label>
            {g.reveals.map((r) => (
              <View
                key={r.seat}
                style={{ ...row, justifyContent: "space-between" }}
              >
                <Label style={{ flex: 1, textAlign: "left" }}>
                  {label(r.seat)}
                </Label>
                <Label color={melon}>{role(r.role)}</Label>
              </View>
            ))}
          </View>
        )}
        {finish && <Controls {...props} />}
      </View>
      {!finish && (
        <View style={{ gap: 14, width: wide ? 340 : "100%" }}>
          <View style={box}>
            <Label size={15} color={iris} style={{ textAlign: "left" }}>
              {t("atTheTable")} · ★ {label(room.hostSeat)}
            </Label>
            {room.members.map((m) => {
              const clue = g.clues.find((c) => c.seat === m.seat);
              const reveal = g.reveals.find((r) => r.seat === m.seat);
              const turn = g.turnSeat === m.seat;
              return (
                <View
                  key={m.seat}
                  style={{ ...row, justifyContent: "space-between" }}
                >
                  <Label
                    size={14}
                    color={online.includes(m.seat) ? mint : muted}
                  >
                    {online.includes(m.seat) ? "●" : "○"}
                  </Label>
                  <Label
                    color={turn ? lime : m.active ? paper : muted}
                    style={{ flex: 1, textAlign: "left" }}
                  >
                    {m.displayName}
                    {m.seat === me.seat ? t("you") : ""}
                  </Label>
                  {reveal ? (
                    <Label color={melon} size={15}>
                      {role(reveal.role)}
                    </Label>
                  ) : clue ? (
                    <Enter
                      style={{
                        maxWidth: "55%",
                        padding: 7,
                        backgroundColor: paper,
                        borderRadius: 10,
                      }}
                    >
                      <Label size={16} color={ink}>
                        {clue.text}
                      </Label>
                    </Enter>
                  ) : (
                    <Label color={turn ? lime : muted}>
                      {turn ? "◀" : "···"}
                    </Label>
                  )}
                </View>
              );
            })}
            <Label size={14} color={muted}>
              {t("onlineAway")}
            </Label>
          </View>
          <Controls {...props} key={room.hostSeat} />
        </View>
      )}
    </View>
  );
}
