import { useState } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import { categoryName, type T } from "./i18n";
import { packs } from "./local/packs";
import {
  Button,
  Enter,
  Label,
  ink,
  iris,
  lime,
  melon,
  muted,
  paper,
  row,
  table,
} from "./ui";

export function useCategories(locale: keyof typeof packs) {
  const [selection, set] = useState<string[] | null>(null);
  const groups = packs[locale];
  const all = Object.keys(groups);
  const selected =
    selection === null ? all : all.filter((id) => selection.includes(id));
  const full = selected.length === all.length;
  const count = selected.reduce((sum, id) => sum + groups[id].length, 0);
  return { all, selected, full, count, set };
}

export function Categories({
  options,
  t,
}: {
  options: ReturnType<typeof useCategories>;
  t: T;
}) {
  const { width, fontScale } = useWindowDimensions();
  const [open, expand] = useState(false);
  const { all, selected, full, count, set } = options;
  const total = selected.length;
  const summary = full
    ? t("categoryAll")
    : t("categoryCount", { count: total, total: all.length });
  const names = selected.map((id) => categoryName(t, id));
  return (
    <View
      style={{
        backgroundColor: table,
        borderRadius: 20,
        padding: 14,
        paddingHorizontal: width < 420 ? 10 : 14,
        gap: 12,
        borderWidth: 2,
        borderColor: !total ? melon : open ? iris : table,
      }}
    >
      <Pressable
        testID="categories"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => expand(!open)}
        style={({ pressed }) => ({
          ...row,
          minHeight: 52,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <View style={{ flex: 1, gap: 3 }}>
          <Label heading size={20} style={{ textAlign: "left" }}>
            {t("wordCategories")}
          </Label>
          <View accessibilityLiveRegion="polite">
            <Label
              testID="category-summary"
              color={total ? muted : melon}
              size={15}
              style={{ textAlign: "left" }}
            >
              {summary} ·{" "}
              {count === 1 ? t("onePair") : t("pairCount", { count })}
            </Label>
          </View>
        </View>
        <View
          style={{
            backgroundColor: ink,
            borderRadius: 14,
            width: 42,
            height: 42,
            justifyContent: "center",
          }}
        >
          <Label heading size={24} color={iris}>
            {open ? "−" : "+"}
          </Label>
        </View>
      </Pressable>
      {!total && (
        <Label color={melon} size={16}>
          {t("categoryRequired")}
        </Label>
      )}
      {!open && !full && !!total && (
        <Label color={lime} size={16} style={{ textAlign: "left" }}>
          {names.join(" · ")}
        </Label>
      )}
      {open && (
        <Enter style={{ gap: 12 }}>
          <View style={row}>
            <View style={{ flex: 1 }}>
              <Button
                small
                color={iris}
                testID="categories-all"
                onPress={() => set(null)}
              >
                {t("selectAllCategories")}
              </Button>
            </View>
            <View style={{ flex: 1 }}>
              <Button
                small
                color={table}
                testID="categories-clear"
                onPress={() => set([])}
              >
                {t("clearCategories")}
              </Button>
            </View>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {all.map((id) => {
              const checked = selected.includes(id);
              const label = categoryName(t, id);
              const toggle = () => {
                const next = checked
                  ? selected.filter((other) => other !== id)
                  : [...selected, id];
                set(next.length === all.length ? null : next);
              };
              return (
                <Pressable
                  key={id}
                  testID={"category-" + id}
                  accessibilityRole="checkbox"
                  accessibilityLabel={label}
                  accessibilityState={{ checked }}
                  aria-checked={checked}
                  onPress={toggle}
                  {...(Platform.OS === "web" && {
                    // React Native Web only handles Space for button-like roles.
                    onKeyDown(event: React.KeyboardEvent) {
                      if (event.key !== " ") return;
                      event.preventDefault();
                      if (!event.repeat) toggle();
                    },
                  })}
                  style={({ pressed }) => ({
                    ...row,
                    gap: 7,
                    justifyContent: "flex-start",
                    minHeight: 50,
                    flexGrow: 1,
                    flexBasis: 152 * fontScale,
                    paddingHorizontal: 8,
                    paddingVertical: 8,
                    backgroundColor: checked ? "#403169" : ink,
                    borderRadius: 15,
                    borderWidth: 2,
                    borderColor: checked ? iris : "#62577D",
                    transform: [{ translateY: pressed ? 2 : 0 }],
                  })}
                >
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 8,
                      backgroundColor: checked ? lime : table,
                      borderColor: checked ? lime : muted,
                      borderWidth: 2,
                      justifyContent: "center",
                    }}
                  >
                    {checked && (
                      <Enter>
                        <Label color={ink} size={15}>
                          ✓
                        </Label>
                      </Enter>
                    )}
                  </View>
                  <Label
                    color={checked ? paper : muted}
                    style={{ flexShrink: 1, textAlign: "left" }}
                    size={width < 420 ? 15 : 16}
                  >
                    {label}
                  </Label>
                </Pressable>
              );
            })}
          </View>
          <Button
            small
            testID="categories-done"
            disabled={!total}
            onPress={() => expand(false)}
          >
            {t("closeCategories")}
          </Button>
        </Enter>
      )}
    </View>
  );
}
