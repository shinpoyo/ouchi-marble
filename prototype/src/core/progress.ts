import type {
  CameraMode,
  CourseId,
  CourseSaveRecord,
  MarbleCount,
  SaveData,
} from '../types';

export const SAVE_STORAGE_KEY = 'ouchi-marble-save-v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function createEmptyCourseRecord(): CourseSaveRecord {
  return {
    cleared: false,
    bestStars: 0,
    bestPerfect: 0,
    bestTimeSec: null,
    bestScore: 0,
  };
}

export function createDefaultSaveData(): SaveData {
  return {
    courses: {
      desk: createEmptyCourseRecord(),
      breakfast: createEmptyCourseRecord(),
      bath: createEmptyCourseRecord(),
    },
    defaultCamera: 'third',
    smoothCamera: true,
    muted: false,
    marbleCount: 1,
  };
}

function isValidMarbleCount(v: unknown): v is MarbleCount {
  return v === 1 || v === 3;
}

function isValidCameraMode(v: unknown): v is CameraMode {
  return v === 'first' || v === 'third' || v === 'side' || v === 'overview';
}

function clampStars(v: unknown): 0 | 1 | 2 | 3 {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  const n = Math.round(v);
  if (n <= 0) return 0;
  if (n >= 3) return 3;
  return n as 1 | 2;
}

function sanitizeCourseRecord(raw: unknown): CourseSaveRecord {
  const def = createEmptyCourseRecord();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;
  return {
    cleared: Boolean(obj.cleared),
    bestStars: clampStars(obj.bestStars),
    bestPerfect: clampStars(obj.bestPerfect),
    bestTimeSec:
      typeof obj.bestTimeSec === 'number' &&
      Number.isFinite(obj.bestTimeSec) &&
      obj.bestTimeSec > 0
        ? obj.bestTimeSec
        : null,
    bestScore:
      typeof obj.bestScore === 'number' && Number.isFinite(obj.bestScore)
        ? Math.max(0, Math.round(obj.bestScore))
        : 0,
  };
}

export function sanitizeSaveData(raw: unknown): SaveData {
  const def = createDefaultSaveData();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;
  const coursesObj =
    obj.courses && typeof obj.courses === 'object'
      ? (obj.courses as Record<string, unknown>)
      : {};
  return {
    courses: {
      desk: sanitizeCourseRecord(coursesObj.desk),
      breakfast: sanitizeCourseRecord(coursesObj.breakfast),
      bath: sanitizeCourseRecord(coursesObj.bath),
    },
    defaultCamera: isValidCameraMode(obj.defaultCamera)
      ? obj.defaultCamera
      : def.defaultCamera,
    smoothCamera:
      typeof obj.smoothCamera === 'boolean' ? obj.smoothCamera : def.smoothCamera,
    muted: typeof obj.muted === 'boolean' ? obj.muted : def.muted,
    marbleCount: isValidMarbleCount(obj.marbleCount)
      ? obj.marbleCount
      : def.marbleCount,
  };
}

export class ProgressStore {
  private memoryData: SaveData = createDefaultSaveData();
  private storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    if (storage !== undefined) {
      this.storage = storage;
    } else if (typeof window !== 'undefined') {
      try {
        this.storage = window.localStorage;
      } catch {
        this.storage = null;
      }
    } else {
      this.storage = null;
    }
    this.memoryData = this.load();
  }

  load(): SaveData {
    if (!this.storage) {
      return sanitizeSaveData(this.memoryData);
    }
    try {
      const raw = this.storage.getItem(SAVE_STORAGE_KEY);
      if (!raw) {
        return createDefaultSaveData();
      }
      const parsed: unknown = JSON.parse(raw);
      this.memoryData = sanitizeSaveData(parsed);
      return sanitizeSaveData(this.memoryData);
    } catch {
      return sanitizeSaveData(this.memoryData);
    }
  }

  save(data: SaveData): void {
    const clean = sanitizeSaveData(data);
    this.memoryData = clean;
    if (!this.storage) return;
    try {
      this.storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // プライベートブラウズや容量制限時はメモリフォールバックでエラーを出さない
    }
  }

  getData(): SaveData {
    return sanitizeSaveData(this.memoryData);
  }

  updateSettings(
    partial: Partial<
      Pick<SaveData, 'defaultCamera' | 'smoothCamera' | 'muted' | 'marbleCount'>
    >
  ): SaveData {
    const next = this.getData();
    if (partial.defaultCamera !== undefined) {
      next.defaultCamera = partial.defaultCamera;
    }
    if (partial.smoothCamera !== undefined) {
      next.smoothCamera = partial.smoothCamera;
    }
    if (partial.muted !== undefined) {
      next.muted = partial.muted;
    }
    if (partial.marbleCount !== undefined) {
      next.marbleCount = partial.marbleCount;
    }
    this.save(next);
    return next;
  }

  // Leave pre-viewer scores intact in existing saves.
  markWatched(courseId: CourseId): void {
    const next = this.getData();
    next.courses[courseId].cleared = true;
    this.save(next);
  }
}
