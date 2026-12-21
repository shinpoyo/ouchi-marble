import * as THREE from 'three';

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable');
  }
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

export interface TextureLibrary {
  wallpaper: THREE.CanvasTexture;
  pointer: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  ruler: THREE.CanvasTexture;
  notebook: THREE.CanvasTexture;
  gingham: THREE.CanvasTexture;
  bathTile: THREE.CanvasTexture;
  mugRedDots: THREE.CanvasTexture;
  mugYellowStripe: THREE.CanvasTexture;
  eraserSleeve: THREE.CanvasTexture;
  canDesk: THREE.CanvasTexture;
  canBreakfast: THREE.CanvasTexture;
  canBath: THREE.CanvasTexture;
  goalFlag: THREE.CanvasTexture;
  dispose(): void;
}

export function createTextureLibrary(): TextureLibrary {
  const textures: THREE.CanvasTexture[] = [];
  const track = (t: THREE.CanvasTexture) => {
    textures.push(t);
    return t;
  };

  const wallpaper = track((() => {
    const [c, ctx] = createCanvas(256, 256);
    ctx.fillStyle = '#fff9eb';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#f8ebd8';
    ctx.fillRect(0, 0, 64, 256);
    ctx.fillRect(128, 0, 64, 256);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? '#f5e5ce' : '#fff8e8';
      ctx.beginPath();
      ctx.arc(32 + i * 64, 64 + (i % 2) * 128, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    return finalizeTexture(c, 32, 18);
  })());
  const pointer = track((() => {
    const [c, ctx] = createCanvas(64, 64);
    ctx.beginPath();
    ctx.moveTo(10, 13);
    ctx.lineTo(32, 47);
    ctx.lineTo(54, 13);
    ctx.closePath();
    ctx.strokeStyle = '#ffffff';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.fillStyle = '#0389da';
    ctx.fill();
    return finalizeTexture(c);
  })());

  // 1. 木目テクスチャ（机・まな板）
  const wood = track(
    (() => {
      const [c, ctx] = createCanvas(512, 512);
      ctx.fillStyle = '#D8A46F';
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 42; i++) {
        const y = (i / 42) * 512;
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(196, 139, 84, 0.45)' : 'rgba(227, 184, 136, 0.45)';
        ctx.lineWidth = 4 + (i % 5) * 2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(
          160,
          y + Math.sin(i * 0.7) * 14,
          350,
          y - Math.cos(i * 0.5) * 12,
          512,
          y + Math.sin(i * 0.3) * 6
        );
        ctx.stroke();
      }
      return finalizeTexture(c, 2, 2);
    })()
  );

  // 2. 30cm黄色木製じょうぎ目盛り
  const ruler = track(
    (() => {
      const [c, ctx] = createCanvas(1024, 256);
      ctx.fillStyle = '#FBC02D';
      ctx.fillRect(0, 0, 1024, 256);
      // 淡い木目スジ
      ctx.fillStyle = 'rgba(245, 166, 35, 0.25)';
      ctx.fillRect(0, 180, 1024, 76);

      // 目盛り（0〜30cm）
      ctx.strokeStyle = '#3E2723';
      ctx.fillStyle = '#3E2723';
      ctx.font = 'bold 28px "Hiragino Maru Gothic ProN", "Yu Gothic", sans-serif';
      ctx.textAlign = 'center';
      const pad = 32;
      const span = 1024 - pad * 2;
      const totalMm = 150; // 0〜30を0.2刻みで鮮明に描画
      for (let i = 0; i <= totalMm; i++) {
        const x = pad + (i / totalMm) * span;
        const isMajor = i % 5 === 0;
        const isMid = i % 5 === 2 || i % 5 === 3;
        const h = isMajor ? 72 : isMid ? 46 : 30;
        ctx.lineWidth = isMajor ? 4 : 2;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();

        // 反対側にも小さめ目盛り
        ctx.beginPath();
        ctx.moveTo(x, 256);
        ctx.lineTo(x, 256 - (isMajor ? 34 : 18));
        ctx.stroke();

        if (isMajor && i % 10 === 0) {
          const cm = Math.round(i / 5);
          ctx.fillText(String(cm), x, 112);
        }
      }
      return finalizeTexture(c, 1, 1);
    })()
  );

  // 3. ノート罫線
  const notebook = track(
    (() => {
      const [c, ctx] = createCanvas(512, 512);
      ctx.fillStyle = '#FDFBF5';
      ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = '#9CC3E6';
      ctx.lineWidth = 3;
      for (let i = 1; i <= 16; i++) {
        const y = (i / 17) * 512;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(512, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#E57373';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(64, 0);
      ctx.lineTo(64, 512);
      ctx.stroke();
      return finalizeTexture(c, 2, 1);
    })()
  );

  // 4. ギンガムチェック食卓クロス
  const gingham = track(
    (() => {
      const [c, ctx] = createCanvas(512, 512);
      ctx.fillStyle = '#FFF8E7';
      ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = 'rgba(255, 178, 186, 0.45)';
      ctx.fillRect(0, 0, 256, 512);
      ctx.fillStyle = 'rgba(255, 178, 186, 0.45)';
      ctx.fillRect(0, 0, 512, 256);
      return finalizeTexture(c, 8, 5);
    })()
  );

  // 5. おふろタイル壁
  const bathTile = track(
    (() => {
      const [c, ctx] = createCanvas(512, 512);
      ctx.fillStyle = '#E1F5FE';
      ctx.fillRect(0, 0, 512, 512);
      const cell = 128;
      for (let gx = 0; gx < 4; gx++) {
        for (let gy = 0; gy < 4; gy++) {
          const x = gx * cell;
          const y = gy * cell;
          // タイル光沢
          ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
          ctx.fillRect(x + 10, y + 10, 32, 14);
          ctx.strokeStyle = '#B3E5FC';
          ctx.lineWidth = 6;
          ctx.strokeRect(x + 3, y + 3, cell - 6, cell - 6);
        }
      }
      return finalizeTexture(c, 22, 13);
    })()
  );

  // 6. 赤水玉マグカップ
  const mugRedDots = track(
    (() => {
      const [c, ctx] = createCanvas(512, 256);
      ctx.fillStyle = '#E55B5B';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#FFFFFF';
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 8; col++) {
          const x = col * 64 + (row % 2 === 0 ? 18 : 50);
          const y = row * 64 + 32;
          ctx.beginPath();
          ctx.arc(x, y, 16, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      return finalizeTexture(c, 1, 1);
    })()
  );

  // 7. パステルイエローマグカップ（白ボーダー2本）
  const mugYellowStripe = track(
    (() => {
      const [c, ctx] = createCanvas(512, 256);
      ctx.fillStyle = '#FFD54F';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 62, 512, 26);
      ctx.fillRect(0, 164, 512, 26);
      return finalizeTexture(c, 1, 1);
    })()
  );

  // 8. 消しゴム3色スリーブ
  const eraserSleeve = track(
    (() => {
      const [c, ctx] = createCanvas(256, 256);
      ctx.fillStyle = '#42A5F5';
      ctx.fillRect(0, 0, 256, 88);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 88, 256, 80);
      ctx.fillStyle = '#263238';
      ctx.fillRect(0, 168, 256, 88);
      return finalizeTexture(c, 1, 1);
    })()
  );

  // 9. 空き缶ラベル（3部屋別）
  const drawStar = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    outerR: number,
    innerR: number,
    fill: string
  ) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  };

  const canDesk = track(
    (() => {
      const [c, ctx] = createCanvas(512, 256);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#29B6F6';
      for (let x = 0; x < 512; x += 64) {
        ctx.fillRect(x, 0, 32, 256);
      }
      ctx.fillStyle = '#FFFDF5';
      ctx.fillRect(0, 74, 512, 108);
      drawStar(ctx, 128, 128, 38, 18, '#FFD54F');
      drawStar(ctx, 384, 128, 38, 18, '#FFD54F');
      return finalizeTexture(c, 1, 1);
    })()
  );

  const canBreakfast = track(
    (() => {
      const [c, ctx] = createCanvas(512, 256);
      ctx.fillStyle = '#FFF8E1';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#EF5350';
      ctx.fillRect(0, 0, 512, 42);
      ctx.fillRect(0, 214, 512, 42);
      for (let x = 40; x < 512; x += 80) {
        ctx.beginPath();
        ctx.arc(x, 128, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#66BB6A';
        ctx.fillRect(x - 10, 100, 20, 8);
        ctx.fillStyle = '#EF5350';
      }
      drawStar(ctx, 256, 128, 36, 17, '#FFD54F');
      return finalizeTexture(c, 1, 1);
    })()
  );

  const canBath = track(
    (() => {
      const [c, ctx] = createCanvas(512, 256);
      ctx.fillStyle = '#4DD0E1';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 14;
      for (let row = 0; row < 3; row++) {
        ctx.beginPath();
        const baseY = 58 + row * 70;
        for (let x = 0; x <= 512; x += 16) {
          const y = baseY + Math.sin((x / 512) * Math.PI * 8) * 14;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      drawStar(ctx, 256, 128, 38, 18, '#FFD54F');
      return finalizeTexture(c, 1, 1);
    })()
  );

  const goalFlag = track(
    (() => {
      const [c, ctx] = createCanvas(256, 128);
      ctx.fillStyle = '#FFFDF5';
      ctx.fillRect(0, 0, 256, 128);
      ctx.strokeStyle = '#FF5252';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, 246, 118);
      ctx.fillStyle = '#FF5252';
      ctx.font = 'bold 48px "Hiragino Maru Gothic ProN", "Yu Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ゴール！', 128, 68);
      return finalizeTexture(c, 1, 1);
    })()
  );

  return {
    wallpaper,
    pointer,
    wood,
    ruler,
    notebook,
    gingham,
    bathTile,
    mugRedDots,
    mugYellowStripe,
    eraserSleeve,
    canDesk,
    canBreakfast,
    canBath,
    goalFlag,
    dispose() {
      for (const t of textures) {
        t.dispose();
      }
    },
  };
}
