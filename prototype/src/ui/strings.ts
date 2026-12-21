import type { CameraMode, CourseId } from '../types';

/**
 * 全UI文言（ひらがな・カタカナ・数字・記号のみ、漢字ゼロ）
 * 仕様書 5.6 準拠
 */
export const UI_STRINGS = {
  app_title: 'おうち ビーだま だいぼうけん',
  app_subtitle: 'すきな へやを えらんでね！',
  portrait_hint: 'よこむき だと もっと みやすいよ',
  title_camera_label: 'はじめの みかた',
  title_marble_1: '1こ',
  title_marble_3: '3こ',
  title_cleared_badge: 'はなまる',
  title_best_time: '{sec}びょう',
  title_best_perfect: 'ぴったんこ {n}/3',

  course_desk: 'べんきょうづくえ',
  course_breakfast: 'あさごはん テーブル',
  course_bath: 'おふろば',

  cam_first: 'めせん',
  cam_third: 'うしろ',
  cam_side: 'よこ',
  cam_overview: 'ぜんたい',
  cam_smooth: 'なめらか',
  cam_instant: 'パッと',

  btn_pon_wait: 'ぽん！',
  btn_pon_now: 'いま ぽん！',
  btn_pon_recharge: 'まってね',
  btn_back: 'もどる',

  msg_start: 'ころがるよ！',
  msg_perfect: 'ぴったんこ！',
  msg_nice: 'ナイス！',
  msg_early: 'もうちょっと！',
  msg_recharge: 'ゆっくり 1かいだけ おしてね',
  msg_retry_default: 'おしい！ もういちど',
  msg_retry_bath: 'ぽちゃん！ もどろうね',
  msg_breath: 'もういっかい！',

  fail_reason_missed: 'タイミングに まにあわなかったよ',
  fail_reason_recharge: 'はやく おしすぎたよ',

  goal_title: 'ゴール！ はなまる！',
  goal_new_best: 'ベスト こうしん！',
  goal_time: '{sec}びょう',
  goal_perfect: 'ぴったんこ {n}/3',
  goal_score: 'てんすう {score}',
  goal_nomiss: 'ノーミス！',
  goal_fails: 'やりなおし {n}かい',

  btn_fp_replay: 'めせんリプレイ',
  btn_again: 'もういちど',
  btn_next: 'つぎの へやへ',
  btn_select: 'へやを えらぶ',

  replay_badge: 'リプレイちゅう',
  btn_replay_again: 'もういちど みる',
  btn_replay_done: 'おわり',

  aria_sound_on: 'おと あり',
  aria_sound_off: 'おと なし',
  aria_marble_1: 'ビーだま 1こ',
  aria_marble_3: 'ビーだま 3こ',
  aria_progress: 'コースの すすみぐあい',
  aria_stars: 'あつめた スター',
  aria_pon_button: 'しかけを うごかす ぽん ボタン',
} as const;

export function getCourseName(id: CourseId): string {
  switch (id) {
    case 'desk':
      return UI_STRINGS.course_desk;
    case 'breakfast':
      return UI_STRINGS.course_breakfast;
    case 'bath':
      return UI_STRINGS.course_bath;
  }
}

export function getCameraLabel(mode: CameraMode): string {
  switch (mode) {
    case 'first':
      return UI_STRINGS.cam_first;
    case 'third':
      return UI_STRINGS.cam_third;
    case 'side':
      return UI_STRINGS.cam_side;
    case 'overview':
      return UI_STRINGS.cam_overview;
  }
}

export function formatTemplate(
  template: string,
  values: Record<string, string | number>
): string {
  let out = template;
  for (const [k, v] of Object.entries(values)) {
    out = out.replace(`{${k}}`, String(v));
  }
  return out;
}
