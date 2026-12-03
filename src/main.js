import './style.css';
import { audio, sfx } from './audio.js';
import { VERSION_LABEL } from './rules.js';
import { addPlayer, getActivePlayer, getPlayers, getPlayerStore, setActivePlayer } from './storage.js';
import { createBirdVision, listVideoDevices, openEnvironmentCamera, saveCameraId } from './vision.js';
import { createXRSession, detectXRMode } from './xr-session.js';
import { startVirtualPigeons } from './mode-virtual.js';
import { startCameraXRPigeons } from './mode-camera-xr.js';
import { startCamera2DPigeons } from './mode-camera-2d.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

let xrType = null;
let xrChecked = false;
let activePlayer = getActivePlayer();

const cam = {
  estado: 'apagada',
  stream: null,
  vision: null,
  video: null,
  devices: [],
  deviceIdx: 0,
  label: '',
  error: ''
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c != null) node.append(c);
  }
  return node;
}

function renderMenu(errorBanner = '') {
  const camOn = cam.estado === 'andando';
  const players = getPlayers();

  const camStatusText = {
    apagada: 'Primero prendé la cámara: el navegador te va a pedir permiso. En el Quest es "cámaras del visor".',
    cargando: 'Prendiendo la cámara y cargando el reconocedor de pájaros (la primera vez baja ~18 MB)…',
    andando: `Cámara andando (${cam.video ? `${cam.video.videoWidth} × ${cam.video.videoHeight}` : ''}${cam.label ? ` · ${cam.label}` : ''}).`,
    error: `No se pudo usar la cámara: ${cam.error}`
  }[cam.estado];

  const xrStatusText = xrType
    ? xrType === 'immersive-ar'
      ? '✅ Visor con realidad mixta detectado: ves tu casa real y las palomas encima.'
      : '✅ Visor VR detectado: se juega en un espacio virtual.'
    : xrChecked
      ? 'Para jugar con el visor abrí esta página en el navegador del Quest. En PC o celu podés jugar en ventana.'
      : 'Buscando visor WebXR…';

  app.replaceChildren(
    el(
      'div',
      { class: 'pantalla' },
      el(
        'div',
        { class: 'barra-superior' },
        el('a', { class: 'volver-hub', href: '/' }, '← Volver al índice'),
        el('p', { class: 'version' }, VERSION_LABEL)
      ),
      errorBanner ? el('p', { class: 'error' }, errorBanner) : null,
      el('div', { class: 'titulo' }, '🕊️ ¡Fuera palomas!'),

      // Jugadores
      el(
        'div',
        { class: 'seccion' },
        el('h2', {}, '¿Quién juega?'),
        el(
          'div',
          { class: 'fichas' },
          players.map((name) => {
            const d = getPlayerStore(name).datos;
            return el(
              'button',
              {
                type: 'button',
                class: `ficha${name === activePlayer ? ' elegida' : ''}`,
                onclick: () => {
                  activePlayer = name;
                  setActivePlayer(name);
                  renderMenu();
                }
              },
              el('b', {}, name),
              el('span', {}, `récord ${d.record || 0} · ${d.total || 0} palomas`)
            );
          })
        ),
        el(
          'form',
          {
            class: 'nuevo',
            onsubmit: (e) => {
              e.preventDefault();
              const added = addPlayer(e.target.nombre.value);
              if (added) {
                activePlayer = added;
                renderMenu();
              }
            }
          },
          el('input', { name: 'nombre', placeholder: 'Nombre nuevo', maxlength: '16', autocomplete: 'off' }),
          el('button', { class: 'chico', type: 'submit' }, 'Agregar')
        )
      ),

      // Palomas reales (Cámara IA)
      el(
        'div',
        { class: 'seccion' },
        el('h2', {}, '📷 Palomas de verdad (Cámara IA)'),
        el(
          'p',
          { class: 'bajada' },
          'La cámara busca palomas reales y les pone mira verde. Apuntás, gatillo y explotan. A los otros pájaros (rojo), no.'
        ),
        camOn ? el('div', { class: 'vista' }, cam.video) : null,
        el('p', { class: 'nota' }, camStatusText),
        camOn
          ? null
          : el('button', { class: 'grande', type: 'button', disabled: cam.estado === 'cargando', onclick: activateCamera }, '1. Prender la cámara'),
        camOn ? el('button', { class: 'grande', type: 'button', onclick: () => launchRealMode('pantalla') }, '2. Jugar en la ventana (2D)') : null,
        camOn && cam.devices.length > 1
          ? el('button', { class: 'chico', type: 'button', onclick: () => switchCamera().then(() => renderMenu()) }, '🔄 Cambiar cámara')
          : null,
        camOn
          ? el('button', { class: 'chico', type: 'button', disabled: !xrType, onclick: () => launchRealMode('xr') }, 'Probar adentro del visor (MR)')
          : null
      ),

      // Palomas virtuales (MR / VR / Ventana)
      el(
        'div',
        { class: 'seccion' },
        el('h2', {}, '🪟 Palomas de mentira, en tu casa'),
        el('p', { class: 'bajada' }, 'Palomas 3D que bajan a tu piso y muebles por niveles. Sirve adentro, de noche o con lluvia.'),
        el('button', { class: 'grande', type: 'button', disabled: !xrType, onclick: () => launchVirtualMode('xr') }, 'Entrar con el visor (MR / VR)'),
        el('button', { class: 'chico', type: 'button', onclick: () => launchVirtualMode('plano') }, 'Jugar en una ventana (PC / Celu)')
      ),

      el('p', { class: 'nota' }, xrStatusText),

      el(
        'div',
        { class: 'ayuda' },
        el('b', {}, 'Cómo se juega'),
        el(
          'ul',
          {},
          el('li', {}, 'Controles: apuntás con el rayo y gatillo. Con las manos: pellizcá índice y pulgar.'),
          el('li', {}, 'Cada pajarito de color que tocás te saca una vida (3 vidas). El palomón gigante vale 5.'),
          el('li', {}, 'Mira de francotirador: joystick derecho acerca (×2, ×4, ×8), botón A la prende/apaga.'),
          el('li', {}, 'Armas: a 10 palomas desbloqueás Escopeta, a 20 Granadas (agarre) y a 35 Ametralladora. B: cambiar arma · Y: láser.')
        )
      )
    )
  );
}

async function syncCamStream(stream) {
  cam.stream = stream;
  cam.devices = await listVideoDevices();
  const activeId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
  const idx = cam.devices.findIndex((d) => d.deviceId === activeId);
  cam.deviceIdx = idx >= 0 ? idx : 0;
  cam.label = cam.devices[cam.deviceIdx]?.label || '';

  const video = cam.video || document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;
  await video.play().catch(() => {});
  for (let i = 0; i < 50 && !video.videoWidth; i++) {
    await new Promise((r) => setTimeout(r, 80));
  }
  cam.video = video;
}

async function activateCamera() {
  audio.despertar();
  cam.estado = 'cargando';
  renderMenu();
  try {
    const [stream, vision] = await Promise.all([openEnvironmentCamera(), cam.vision || createBirdVision('./vision/')]);
    cam.vision = vision;
    await syncCamStream(stream);
    cam.estado = 'andando';
  } catch (err) {
    cam.estado = 'error';
    cam.error =
      err?.name === 'NotAllowedError'
        ? 'no diste permiso. En el Quest: permisos del sitio → "cámaras del visor".'
        : String(err?.message || err);
  }
  renderMenu();
}

async function switchCamera() {
  const devices = await listVideoDevices();
  cam.devices = devices;
  if (devices.length <= 1) return null;
  const activeId = cam.stream?.getVideoTracks?.()[0]?.getSettings?.().deviceId;
  const currentIdx = devices.findIndex((d) => d.deviceId === activeId);
  cam.deviceIdx = ((currentIdx >= 0 ? currentIdx : cam.deviceIdx) + 1) % devices.length;
  const chosen = devices[cam.deviceIdx];
  saveCameraId(chosen.deviceId);
  if (cam.stream) {
    for (const t of cam.stream.getTracks()) t.stop();
    cam.stream = null;
  }
  const stream = await openEnvironmentCamera(chosen.deviceId);
  await syncCamStream(stream);
  return {
    stream: cam.stream.clone(),
    label: `Cámara ${cam.deviceIdx + 1}/${devices.length}: ${chosen.label || `#${cam.deviceIdx + 1}`}`
  };
}

function launchRealMode(kind) {
  audio.despertar();
  const store = getPlayerStore(activePlayer);
  const ronda = Number(params.get('ronda')) || undefined;
  const meta = Number(params.get('meta')) || undefined;

  if (kind === 'pantalla') {
    startCamera2DPigeons({
      app,
      sfx,
      guardado: store,
      vision: cam.vision,
      stream: cam.stream.clone(),
      alVolver: () => renderMenu(),
      alCambiarCamara: cam.devices.length > 1 ? switchCamera : null,
      ronda,
      meta
    });
    return;
  }

  let switchToWindow = false;
  const session = createXRSession({
    modo: 'xr',
    tipo: xrType,
    alSalir: () => (switchToWindow ? launchRealMode('pantalla') : renderMenu())
  });

  startCameraXRPigeons(session, {
    sfx,
    guardado: store,
    jugador: activePlayer,
    vision: cam.vision,
    video: cam.video,
    ronda,
    meta,
    alVentana: () => {
      switchToWindow = true;
    }
  });

  session.listo.catch(() => renderMenu('No se pudo abrir el visor. Probá desde el navegador del Quest.'));
}

function launchVirtualMode(modo) {
  audio.despertar();
  const store = getPlayerStore(activePlayer);
  const session = createXRSession({
    modo,
    tipo: xrType,
    espacio: 'local-floor',
    extras: ['plane-detection'],
    alSalir: () => renderMenu()
  });

  if (modo === 'plano') {
    session.camara.position.set(0, 1.65, 0.4);
    session.camara.lookAt(0, 0.85, -1.4);
    session.camara.updateProjectionMatrix();
  }

  startVirtualPigeons(session, {
    sfx,
    guardado: store,
    jugador: activePlayer,
    ronda: Number(params.get('ronda')) || undefined,
    meta: Number(params.get('meta')) || undefined
  });

  session.listo.catch(() => renderMenu('No se pudo abrir el visor. Probá desde el navegador del Quest.'));
}

document.addEventListener('visibilitychange', () => (document.hidden ? audio.silenciar('pestana') : audio.volver('pestana')));

renderMenu();
detectXRMode().then((t) => {
  xrType = t;
  xrChecked = true;
  renderMenu();
});
