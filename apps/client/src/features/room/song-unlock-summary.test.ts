import assert from "node:assert/strict";
import test from "node:test";
import type { SongPack, SongUnlockSettings } from "@infinitas/shared";
import { isSongUnlockUnset, previewSongUnlockFilter, summarizeSongPacks } from "./song-unlock-summary";

const allUnlocked = {
  bit_unlocked: true,
  djp_unlocked: true,
  allow_leggendaria: true,
  owned_pack_ids: [1, 2, 3],
} satisfies SongUnlockSettings;

const unset = {
  bit_unlocked: false,
  djp_unlocked: false,
  allow_leggendaria: false,
  owned_pack_ids: [],
} satisfies SongUnlockSettings;

const noCommonUnlocks = {
  include_bit: false,
  include_djp: false,
  include_leggendaria: false,
  common_pack_ids: [],
};

test("全員がすべて解禁済みなら、すべての条件が共通になる", () => {
  assert.deepEqual(previewSongUnlockFilter([allUnlocked, allUnlocked]), {
    include_bit: true,
    include_djp: true,
    include_leggendaria: true,
    common_pack_ids: [1, 2, 3],
  });
});

test("1人だけ BIT が OFF の場合、BIT と共通範囲外のパックだけが外れる", () => {
  const partialUnlocks = { ...allUnlocked, bit_unlocked: false, owned_pack_ids: [3, 3, 2, 5] };
  assert.deepEqual(previewSongUnlockFilter([allUnlocked, partialUnlocks]), {
    include_bit: false,
    include_djp: true,
    include_leggendaria: true,
    common_pack_ids: [2, 3],
  });
  assert.deepEqual(partialUnlocks.owned_pack_ids, [3, 3, 2, 5]);
});

test("1人だけ未設定、または以前のスナップショットで設定が欠けている場合", () => {
  assert.deepEqual(previewSongUnlockFilter([allUnlocked, unset, allUnlocked]), noCommonUnlocks);
  assert.deepEqual(previewSongUnlockFilter([allUnlocked, undefined]), noCommonUnlocks);
});

test("1人だけパックがなくても、全員が解禁済みの曲は残る", () => {
  assert.deepEqual(previewSongUnlockFilter([allUnlocked, { ...allUnlocked, owned_pack_ids: [] }]), {
    include_bit: true,
    include_djp: true,
    include_leggendaria: true,
    common_pack_ids: [],
  });
});

test("全員がパックを持っていない場合と、参加者がいない場合", () => {
  assert.deepEqual(previewSongUnlockFilter([unset, unset]), noCommonUnlocks);
  assert.deepEqual(previewSongUnlockFilter([]), noCommonUnlocks);
});

test("パックを所持しているか、どれか1つの解禁条件が ON なら設定済み", () => {
  assert.equal(isSongUnlockUnset(unset), true);
  assert.equal(isSongUnlockUnset(undefined), true);
  assert.equal(isSongUnlockUnset({ ...unset, owned_pack_ids: [1] }), false);
  assert.equal(isSongUnlockUnset({ ...unset, bit_unlocked: true }), false);
  assert.equal(isSongUnlockUnset({ ...unset, djp_unlocked: true }), false);
  assert.equal(isSongUnlockUnset({ ...unset, allow_leggendaria: true }), false);
});

const catalog = [3, 2, 1].map((id): SongPack => ({
  inf_pack_id: id,
  pack_code: `pack_${id}`,
  pack_name: `楽曲パック vol.${id}`,
  display_order: id,
  created_at: "2026-12-29T00:00:00.000Z",
  updated_at: "2026-12-29T00:00:00.000Z",
}));

test("カタログ順で正式名を表示できるように共通・対象外パックを分類する", () => {
  const [third, second, first] = catalog;
  assert.ok(third && second && first);
  assert.deepEqual(summarizeSongPacks([1, 3, 3], [...catalog, first]), {
    count: 2,
    total: 3,
    lists: { common: [third, first], excluded: [second] },
  });
  assert.deepEqual(summarizeSongPacks([], catalog), {
    count: 0,
    total: 3,
    lists: { common: [], excluded: catalog },
  });
  assert.deepEqual(summarizeSongPacks([], []), {
    count: 0,
    total: 0,
    lists: { common: [], excluded: [] },
  });
});

test("カタログが未取得か、共通パックがカタログにないときは件数のみ", () => {
  const countOnly = { count: 1, total: null, lists: null };
  assert.deepEqual(summarizeSongPacks([1], null), countOnly);
  assert.deepEqual(summarizeSongPacks([99], catalog), countOnly);
});
