import type { T } from "../i18n";
import React, { useState, useEffect, useRef } from "react";
import { View } from "react-native";
import { historyStore } from "./store";
import type { Result } from "./model";
import {
  Button,
  Label,
  Enter,
  row,
  iris,
  melon,
  mint,
  muted,
  table,
} from "../ui";

// Snapshot only the allowlisted terminal summary. Revision changes never replay a write.
export function SaveResult({ result, t }: { result: Result; t: T }) {
  const saved = useRef("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (saved.current === result.gameId) return;
    saved.current = result.gameId;
    historyStore(result).catch(() => setFailed(true));
  }, [result]);
  return failed ? (
    <Label color={melon}>{t("couldntSaveOnThisDeviceYou")}</Label>
  ) : null;
}
export function History({
  t,
  lang,
  back,
}: {
  t: T;
  lang: "en" | "id";
  back: () => void;
}) {
  const [rows, setRows] = useState<Result[]>();
  const [failed, fail] = useState(false),
    [confirm, ask] = useState(false);
  const load = (clear?: "clear") => {
    historyStore(clear)
      .then((items) => {
        setRows(items);
        ask(false);
      })
      .catch(() => fail(true));
  };
  useEffect(() => {
    load();
  }, []);
  return (
    <View style={{ gap: 14 }}>
      <Label heading size={34}>
        {t("history")}
      </Label>
      <Label color={muted}>{t("last50GamesOnThisDevice")}</Label>
      <Button color={table} small onPress={back} testID="history-back">
        {t("back")}
      </Button>
      {failed ? (
        <Label color={melon}>{t("deviceStorageUnavailable")}</Label>
      ) : !rows ? (
        <Label>…</Label>
      ) : rows.length === 0 ? (
        <Label testID="empty">{t("finishAGameToSeeIt")}</Label>
      ) : (
        <>
          {confirm ? (
            <View style={{ gap: 10 }}>
              <Label>{t("deleteAllResultsFromThisDevice")}</Label>
              <Button
                testID="cancel-clear"
                small
                color={table}
                onPress={() => ask(false)}
              >
                {t("cancel")}
              </Button>
              <Button
                testID="confirm-clear"
                small
                color={melon}
                onPress={() => load("clear")}
              >
                {t("deleteAll")}
              </Button>
            </View>
          ) : (
            <Button
              testID="clear"
              color={melon}
              small
              onPress={() => ask(true)}
            >
              {t("clearHistory")}
            </Button>
          )}
          {rows.map((r) => (
            <Enter key={r.gameId}>
              <View
                testID="history-row"
                style={{
                  padding: 16,
                  backgroundColor: table,
                  borderRadius: 18,
                  gap: 6,
                }}
              >
                <View
                  style={{
                    ...row,
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                  }}
                >
                  <Label size={15} color={iris}>
                    {r.mode === "offline" ? t("passPlay") : t("online")}
                  </Label>
                  <Label size={14} color={muted}>
                    {new Date(r.endedAt).toLocaleString(
                      lang === "id" ? "id-ID" : "en-GB",
                      { dateStyle: "medium", timeStyle: "short" },
                    )}
                  </Label>
                </View>
                <Label heading size={22} color={mint}>
                  {r.winner === "civilian"
                    ? t("civilian")
                    : r.winner === "mrWhite"
                      ? "Mr. White"
                      : "Undercover"}
                  {t("wins")}
                </Label>
                <Label>
                  {r.playerCount} {t("players")} · {r.rounds}{" "}
                  {r.rounds === 1 ? t("round") : t("rounds")} ·{" "}
                  {r.wordLocale.toUpperCase()}
                </Label>
              </View>
            </Enter>
          ))}
        </>
      )}
    </View>
  );
}
