// Visión por computadora (MediaPipe Worker + tracking + detector de cámara frenada en Quest)

export async function createBirdVision(basePath = './vision/', { umbral = 0.22 } = {}) {
  const baseUrl = new URL(basePath, location.href).href;
  const worker = new Worker(baseUrl + 'trabajador.js');

  await new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      if (e.data.tipo === 'listo') resolve();
      else if (e.data.tipo === 'error') reject(new Error(e.data.error));
    };
    worker.onerror = (e) => reject(new Error(e.message || 'No arrancó el reconocedor'));
    worker.postMessage({ tipo: 'iniciar', base: baseUrl, umbral });
  });

  let busy = false;
  let seq = 0;
  let pending = null;
  let pendingCrop = null;
  let lastMs = 0;
  let lastError = '';

  worker.onmessage = (e) => {
    if (e.data.tipo === 'error') {
      lastError = e.data.error || 'Error en reconocedor';
      return;
    }
    if (e.data.tipo !== 'resultado' || !pending) return;
    const res = pending;
    const crop = pendingCrop;
    pending = null;
    pendingCrop = null;
    busy = false;
    lastMs = e.data.ms || 0;
    const raw = e.data.cajas || [];
    if (!crop) {
      res(raw);
      return;
    }
    res(
      raw.map((c) => ({
        ...c,
        x: crop.ox + c.x * crop.sw,
        y: crop.oy + c.y * crop.sh,
        w: c.w * crop.sw,
        h: c.h * crop.sh
      }))
    );
  };

  return {
    analizar(video, zoom = 1) {
      if (busy || !video || !video.videoWidth || !video.videoHeight) return null;
      busy = true;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const z = Math.max(1, Number(zoom) || 1);

      let bmpPromise;
      let crop = null;
      if (z > 1.05) {
        const sw = Math.max(64, Math.round(vw / z));
        const sh = Math.max(64, Math.round(vh / z));
        const sx = Math.floor((vw - sw) / 2);
        const sy = Math.floor((vh - sh) / 2);
        const targetW = Math.min(768, sw);
        const targetH = Math.max(2, Math.round((targetW * sh) / sw));
        crop = { ox: sx / vw, oy: sy / vh, sw: sw / vw, sh: sh / vh };
        bmpPromise = createImageBitmap(video, sx, sy, sw, sh, {
          resizeWidth: targetW,
          resizeHeight: targetH,
          resizeQuality: 'medium'
        });
      } else {
        const w = Math.min(768, vw);
        const h = Math.max(2, Math.round((w * vh) / vw));
        bmpPromise = createImageBitmap(video, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' });
      }

      return bmpPromise
        .then(
          (bmp) =>
            new Promise((resolve) => {
              pending = resolve;
              pendingCrop = crop;
              worker.postMessage({ tipo: 'cuadro', id: ++seq, imagen: bmp }, [bmp]);
            })
        )
        .catch(() => {
          busy = false;
          pending = null;
          pendingCrop = null;
          return [];
        });
    },
    ms: () => lastMs,
    error: () => lastError,
    cerrar() {
      worker.terminate();
    }
  };
}

const BACK_RE = /\b(back|rear|environment|trasera|posterior)\b/i;
const FRONT_RE = /\b(front|user|selfie|frontal|facetime)\b/i;
const ULTRAWIDE_RE = /(ultra[\s-]*wide|gran\s*angular|super[\s-]*wide|0\.[56]x|\bwide\s*angle\b)/i;
const AUX_BAD_RE = /\b(macro|depth|profundidad|tof|ir|infrared|mono|monochrome|bokeh)\b/i;
const TELE_RE = /\b(tele|telephoto|periscope|3x|5x|10x)\b/i;
const MAIN_GOOD_RE = /\b(main|principal|triple|dual\s*wide|back\s*camera|rear\s*camera)\b/i;
const PREF_CAM_KEY = 'palomas.preferredCameraId';

export function scoreBackCamera(device, index = 0) {
  const label = (device?.label || '').trim();
  const caps = typeof device?.getCapabilities === 'function' ? device.getCapabilities() : null;
  const facing = Array.isArray(caps?.facingMode) ? caps.facingMode : [];

  const isFront = facing.includes('user') || (!facing.includes('environment') && FRONT_RE.test(label));
  if (isFront) return -10000;

  const isBack = facing.includes('environment') || BACK_RE.test(label);
  let score = isBack ? 1000 : 0;

  if (ULTRAWIDE_RE.test(label)) score -= 600;
  if (AUX_BAD_RE.test(label)) score -= 700;
  if (TELE_RE.test(label)) score -= 250;
  if (MAIN_GOOD_RE.test(label)) score += 150;

  const cam2 = label.match(/camera2\s+(\d+)/i);
  if (cam2) {
    const idNum = Number(cam2[1]);
    if (idNum === 0) score += 300;
    else score -= idNum * 25;
  }

  if (caps) {
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      score += 80;
    }
    const mp = ((caps.width?.max || 0) * (caps.height?.max || 0)) / 1e6;
    if (mp > 0) score += Math.min(120, mp * 10);
  }

  return score - index * 0.1;
}

export function pickBestBackCamera(devices) {
  if (!Array.isArray(devices) || devices.length === 0) return null;
  let best = null;
  let bestScore = -Infinity;
  devices.forEach((d, idx) => {
    if (!d.deviceId) return;
    const s = scoreBackCamera(d, idx);
    if (s > bestScore) {
      bestScore = s;
      best = d;
    }
  });
  return bestScore > 0 ? { device: best, score: bestScore } : null;
}

export function getSavedCameraId() {
  try {
    return localStorage.getItem(PREF_CAM_KEY) || null;
  } catch {
    return null;
  }
}

export function saveCameraId(deviceId) {
  try {
    if (deviceId) localStorage.setItem(PREF_CAM_KEY, deviceId);
    else localStorage.removeItem(PREF_CAM_KEY);
  } catch {}
}

export async function listVideoDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'videoinput');
}

async function requestStream(videoConstraints) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints });
  } catch (err) {
    if (err?.name === 'OverconstrainedError') {
      return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }
    throw err;
  }
}

export async function openEnvironmentCamera(deviceId = null) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Este navegador no permite acceso a la cámara (requiere HTTPS).');
  }

  if (deviceId) {
    try {
      return await requestStream({ deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } });
    } catch {
      return await requestStream({ facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } });
    }
  }

  const preDevices = await listVideoDevices();
  const hasLabels = preDevices.some((d) => d.deviceId && d.label);

  const savedId = getSavedCameraId();
  if (savedId && preDevices.some((d) => d.deviceId === savedId)) {
    try {
      return await requestStream({ deviceId: { exact: savedId }, width: { ideal: 1920 }, height: { ideal: 1080 } });
    } catch {
      saveCameraId(null);
    }
  }

  if (hasLabels && preDevices.length > 1) {
    const picked = pickBestBackCamera(preDevices);
    if (picked?.device?.deviceId) {
      try {
        return await requestStream({ deviceId: { exact: picked.device.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } });
      } catch {}
    }
  }

  const initialStream = await requestStream({ facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } });

  const devices = await listVideoDevices();
  if (devices.length <= 1) return initialStream;

  const activeId = initialStream.getVideoTracks()[0]?.getSettings?.().deviceId;
  const activeIdx = devices.findIndex((d) => d.deviceId === activeId);
  const activeScore = activeIdx >= 0 ? scoreBackCamera(devices[activeIdx], activeIdx) : -Infinity;
  const picked = pickBestBackCamera(devices);

  if (picked?.device?.deviceId && picked.device.deviceId !== activeId && picked.score > activeScore + 10) {
    for (const t of initialStream.getTracks()) t.stop();
    try {
      return await requestStream({ deviceId: { exact: picked.device.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } });
    } catch {
      return await requestStream({ facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } });
    }
  }

  return initialStream;
}

export function createBirdTracker({ cerca = 0.12, vida = 1400 } = {}) {
  let nextId = 0;
  const pistas = [];

  return {
    pistas,
    actualizar(cajas, now) {
      for (const box of cajas) {
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        let match = null;
        let bestDist = Infinity;
        for (const tr of pistas) {
          if (tr.visto === now) continue;
          const dist = Math.hypot(tr.cx - cx, tr.cy - cy);
          if (dist < bestDist && dist < Math.max(cerca, tr.w * 0.9)) {
            bestDist = dist;
            match = tr;
          }
        }
        if (!match) {
          match = {
            id: `blanco-${nextId++}`,
            vistos: 0,
            suma: 0,
            seguro: 0,
            palomaTop: 0,
            maxPuntaje: 0,
            cx,
            cy,
            w: box.w,
            h: box.h,
            especie: ''
          };
          pistas.push(match);
        }
        match.cx += (cx - match.cx) * 0.6;
        match.cy += (cy - match.cy) * 0.6;
        match.w += (box.w - match.w) * 0.6;
        match.h += (box.h - match.h) * 0.6;
        match.vistos++;
        match.suma += box.p || 0;
        match.seguro += box.seguro || 0;
        if (box.palomaTop) match.palomaTop++;
        if ((box.puntaje || 0) > match.maxPuntaje) match.maxPuntaje = box.puntaje || 0;
        if (box.especie) match.especie = box.especie;
        match.visto = now;
        match.caja = box;
      }
      for (let i = pistas.length - 1; i >= 0; i--) {
        if (now - pistas[i].visto > vida) pistas.splice(i, 1);
      }
    },
    tipo(tr) {
      // Si EfficientDet está muy seguro (>=0.30) lo mostramos de inmediato; si es dudoso, pedimos 2 cuadros
      if (tr.vistos < 2 && tr.maxPuntaje < 0.30) return null;
      if (tr.suma / tr.vistos >= 0.18 || tr.palomaTop / tr.vistos >= 0.5) return 'paloma';
      return 'otro';
    },
    sacar(tr) {
      const idx = pistas.indexOf(tr);
      if (idx >= 0) pistas.splice(idx, 1);
    }
  };
}

export function createCameraWatchdog(video) {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 12;
  const g = c.getContext('2d', { willReadFrequently: true });
  let prev = null;
  let lastChange = performance.now();
  let lastCheck = 0;

  return {
    revisar(now = performance.now()) {
      if (now - lastCheck < 500) return;
      lastCheck = now;
      if (!video || video.readyState < 2) return;
      g.drawImage(video, 0, 0, 16, 12);
      const data = g.getImageData(0, 0, 16, 12).data;
      let diff = 0;
      if (prev) {
        for (let i = 0; i < data.length; i += 4) {
          diff += Math.abs(data[i] - prev[i]) + Math.abs(data[i + 1] - prev[i + 1]);
        }
      }
      if (!prev || diff > 0) lastChange = now;
      prev = data;
    },
    frenada: (now = performance.now()) => !video || video.readyState < 2 || now - lastChange > 1500
  };
}
