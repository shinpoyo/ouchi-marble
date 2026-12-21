import type { CameraMode, CourseId, MarbleCount } from '../types';

export function getCameraIconSvg(mode: CameraMode): string {
  switch (mode) {
    case 'first':
      // 目（めせん）
      return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 16C6.5 9.5 11.2 7 16 7s9.5 2.5 13 9c-3.5 6.5-8.2 9-13 9s-9.5-2.5-13-9Z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><circle cx="16" cy="16" r="4.5" fill="currentColor"/><circle cx="17.5" cy="14.5" r="1.4" fill="#FFFDF5"/></svg>`;
    case 'third':
      // ビー玉と前方矢印（うしろ）
      return `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="12" cy="20" r="6.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M10 18c1.5-2 3.5-2 4.5 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M18 14l8-6m0 0h-6m6 0v6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'side':
      // 横断面（よこ）
      return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 22h8l5-8h11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="17" cy="9.5" r="3.5" fill="currentColor"/><path d="M4 26h24" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 3" stroke-linecap="round"/></svg>`;
    case 'overview':
      // 部屋全体俯瞰（ぜんたい）
      return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 14L16 5l11 9v12H5V14Z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><circle cx="11" cy="20" r="2.2" fill="currentColor"/><path d="M13 20c3-4 6-4 8-1" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
  }
}

export function getCourseIconSvg(id: CourseId): string {
  switch (id) {
    case 'desk':
      // 定規とえんぴつ
      return `<svg viewBox="0 0 64 48" aria-hidden="true">
        <rect x="6" y="28" width="52" height="12" rx="3" fill="#FBC02D" stroke="#3E2723" stroke-width="2.2"/>
        <path d="M14 28v5M22 28v7M30 28v5M38 28v7M46 28v5M54 28v7" stroke="#3E2723" stroke-width="2"/>
        <path d="M12 19L44 7l6 6-32 12-7 1 1-7Z" fill="#43A047" stroke="#3E2723" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M12 19l-4 7 8-1" fill="#F5D08A" stroke="#3E2723" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="52" cy="18" r="6" fill="#29B6F6" stroke="#3E2723" stroke-width="2"/>
      </svg>`;
    case 'breakfast':
      // 食パンとマグカップ
      return `<svg viewBox="0 0 64 48" aria-hidden="true">
        <rect x="8" y="14" width="24" height="24" rx="6" fill="#F5D08A" stroke="#B87333" stroke-width="3"/>
        <rect x="35" y="16" width="18" height="22" rx="4" fill="#FFD54F" stroke="#3E2723" stroke-width="2.2"/>
        <path d="M53 21h4a4 4 0 0 1 0 10h-4" fill="none" stroke="#3E2723" stroke-width="2.5"/>
        <path d="M40 12c0-3 3-3 3-6M46 12c0-3 3-3 3-6" fill="none" stroke="#FF8A65" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="20" cy="26" r="5" fill="#29B6F6" stroke="#3E2723" stroke-width="1.8"/>
      </svg>`;
    case 'bath':
      // アヒルと泡
      return `<svg viewBox="0 0 64 48" aria-hidden="true">
        <path d="M6 38c6-4 12 4 18 0s12 4 18 0 12 4 16 0" fill="none" stroke="#29B6F6" stroke-width="3.5" stroke-linecap="round"/>
        <ellipse cx="29" cy="29" rx="14" ry="9" fill="#FFD54F" stroke="#3E2723" stroke-width="2.2"/>
        <circle cx="40" cy="19" r="7.5" fill="#FFD54F" stroke="#3E2723" stroke-width="2.2"/>
        <path d="M47 18l7 2-7 3Z" fill="#FF7043" stroke="#3E2723" stroke-width="1.8" stroke-linejoin="round"/>
        <circle cx="42" cy="17.5" r="1.6" fill="#3E2723"/>
        <circle cx="15" cy="14" r="4.5" fill="#FFFFFF" stroke="#4FC3F7" stroke-width="2"/>
        <circle cx="24" cy="10" r="3" fill="#FFFFFF" stroke="#4FC3F7" stroke-width="2"/>
      </svg>`;
  }
}

export function getStarSvg(filled: boolean): string {
  const fill = filled ? '#FFD54F' : '#E0D8C8';
  const stroke = filled ? '#F57F17' : '#BDB3A3';
  return `<svg viewBox="0 0 32 32" class="icon-star ${filled ? 'is-filled' : ''}" aria-hidden="true">
    <path d="M16 3.2l3.8 7.8 8.6 1.2-6.2 6.1 1.5 8.5L16 22.8l-7.7 4 1.5-8.5-6.2-6.1 8.6-1.2L16 3.2Z"
      fill="${fill}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round"/>
  </svg>`;
}

export function getBackIconSvg(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true">
    <path d="M20 7L10 16l10 9" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

export function getSoundIconSvg(muted: boolean): string {
  if (muted) {
    return `<svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M5 12h6l7-6v20l-7-6H5v-8Z" fill="currentColor"/>
      <path d="M22 12l6 8M28 12l-6 8" stroke="#E53935" stroke-width="3" stroke-linecap="round"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 32 32" aria-hidden="true">
    <path d="M5 12h6l7-6v20l-7-6H5v-8Z" fill="currentColor"/>
    <path d="M22 11c2.2 2.2 2.2 7.8 0 10M25.5 8c3.8 3.8 3.8 12.2 0 16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
  </svg>`;
}

export function getGoalCanIconSvg(): string {
  return `<svg viewBox="0 0 28 28" aria-hidden="true">
    <rect x="6" y="7" width="16" height="17" rx="3" fill="#29B6F6" stroke="#3E2723" stroke-width="2"/>
    <ellipse cx="14" cy="7" rx="8" ry="2.6" fill="#ECEFF1" stroke="#3E2723" stroke-width="2"/>
    <path d="M14 11l1.4 2.8 3 .4-2.2 2.1.5 3-2.7-1.4-2.7 1.4.5-3-2.2-2.1 3-.4L14 11Z" fill="#FFD54F"/>
  </svg>`;
}

export function getCrownSvg(): string {
  return `<svg viewBox="0 0 28 24" class="icon-crown" aria-hidden="true">
    <path d="M3 19L5 7l6 5 3-7 3 7 6-5 2 12H3Z" fill="#FFD54F" stroke="#E65100" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="14" cy="4.2" r="1.8" fill="#FF5252"/>
    <circle cx="5" cy="6.2" r="1.5" fill="#29B6F6"/>
    <circle cx="23" cy="6.2" r="1.5" fill="#29B6F6"/>
  </svg>`;
}

export function getMarbleCountIconSvg(count: MarbleCount): string {
  if (count === 3) {
    return `<svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="10.5" r="6.2" fill="#29B6F6" stroke="#3E2723" stroke-width="2"/>
      <circle cx="14.2" cy="8.8" r="1.6" fill="#E1F5FE"/>
      <circle cx="9.8" cy="21.5" r="6.2" fill="#FF5252" stroke="#3E2723" stroke-width="2"/>
      <circle cx="8" cy="19.8" r="1.6" fill="#FFCDD2"/>
      <circle cx="22.2" cy="21.5" r="6.2" fill="#FFCA28" stroke="#3E2723" stroke-width="2"/>
      <circle cx="20.4" cy="19.8" r="1.6" fill="#FFF9C4"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="10.5" fill="#29B6F6" stroke="#3E2723" stroke-width="2.2"/>
    <path d="M10.5 19c2.5-5.5 7.5-5.5 11-2" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="12.5" cy="12" r="2.2" fill="#E1F5FE"/>
  </svg>`;
}

export function getHanamaruSvg(): string {
  return `<svg viewBox="0 0 160 160" class="hanamaru-svg" aria-hidden="true">
    <g fill="none" stroke="#FF5252" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
      <path class="hanamaru-petals" d="M80 18 C92 4 116 14 112 34 C132 30 146 52 132 68 C150 80 144 106 124 108 C132 126 112 144 94 134 C86 152 60 150 56 130 C36 138 20 118 30 100 C12 90 16 64 36 60 C26 42 46 22 64 32 C68 20 74 18 80 18 Z"/>
      <path class="hanamaru-spiral" d="M82 54 C99 54 110 68 108 85 C106 102 90 112 73 108 C56 104 48 86 54 70 C60 56 76 50 90 58 C100 64 103 78 96 89 C89 98 76 99 68 92 C62 86 64 74 73 71 C80 69 87 74 86 81"/>
    </g>
  </svg>`;
}
