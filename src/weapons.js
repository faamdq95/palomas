import * as THREE from 'three';
import { createPanel, drawText, PX_PER_M } from './ui3d.js';

const ZOOM_LEVELS = [1, 2, 4, 8];
const SCOPE_RADIUS = 0.11;
const SCOPE_DIST = 0.5;
const DEG = Math.PI / 180;

export const WEAPONS = {
  lanzador: { nombre: 'Lanzador', color: 0xd9a131, desde: 0 },
  escopeta: { nombre: 'Escopeta', color: 0xc9695a, desde: 10 },
  automatica: { nombre: 'Ametralladora', color: 0x5f9fd1, desde: 35 }
};

export const GRENADE_UNLOCK_AT = 20;
export const GRENADES_PER_ROUND = 3;
const SHOTGUN_CONE = 7 * DEG;
const AUTO_INTERVAL = 0.15;

export const unlockedWeapons = (total) => Object.keys(WEAPONS).filter((k) => total >= WEAPONS[k].desde);

function buildWeaponMesh(kind = 'lanzador') {
  const g = new THREE.Group();
  const accent = WEAPONS[kind].color;
  const mat = (c) => new THREE.MeshLambertMaterial({ color: c });

  const box = (w, h, d, c, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c));
    m.position.set(x, y, z);
    m.rotation.x = rx;
    g.add(m);
  };
  const cyl = (r, len, c, x, y, z) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14).rotateX(Math.PI / 2), mat(c));
    m.position.set(x, y, z);
    g.add(m);
  };

  box(0.04, 0.05, 0.16, 0x2b2f36, 0, -0.012, 0.03);
  box(0.03, 0.09, 0.034, 0x3a3f48, 0, -0.07, 0.085, 0.35);
  box(0.042, 0.008, 0.12, accent, 0, 0.016, 0.03);

  if (kind === 'escopeta') {
    cyl(0.009, 0.13, 0x15171a, -0.011, -0.012, -0.105);
    cyl(0.009, 0.13, 0x15171a, 0.011, -0.012, -0.105);
  } else {
    cyl(0.011, 0.12, 0x15171a, 0, -0.012, -0.1);
  }
  if (kind === 'automatica') {
    box(0.022, 0.07, 0.03, accent, 0, -0.06, -0.02, -0.2);
  }

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(kind === 'escopeta' ? 0.022 : 0.013, 0.004, 8, 20),
    new THREE.MeshBasicMaterial({ color: accent })
  );
  ring.position.set(0, -0.012, -0.162);
  g.add(ring);

  cyl(0.016, 0.11, 0x15171a, 0, 0.038, 0.02);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.013, 20), new THREE.MeshBasicMaterial({ color: 0x5fd0ff }));
  lens.position.set(0, 0.038, 0.0755);
  g.add(lens);
  return g;
}

export function createWeaponSystem(session, { sfx, juego }) {
  const { escena, renderer, controles } = session;
  let zoom = 1;
  let lastZoom = 4;
  let stickLatch = 0;
  let btnALatch = false;
  let btnBLatch = false;
  let btnYLatch = false;

  let currentWeapon = 'lanzador';
  let laserOn = juego.laser !== false;
  const knownWeapons = unlockedWeapons(juego.total());
  let grenadesUnlocked = juego.total() >= GRENADE_UNLOCK_AT;
  const flyingGrenades = [];

  // Sniper scope render-target lens
  const scopeGroup = new THREE.Group();
  scopeGroup.visible = false;
  escena.add(scopeGroup);

  const scopeRT = new THREE.WebGLRenderTarget(512, 512);
  scopeRT.texture.colorSpace = THREE.SRGBColorSpace;
  const scopeCam = new THREE.PerspectiveCamera(10, 1, 0.05, 60);

  const lensMesh = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48),
    new THREE.MeshBasicMaterial({ map: scopeRT.texture, transparent: true, depthTest: false })
  );
  lensMesh.renderOrder = 10;
  const lensBack = new THREE.Mesh(
    lensMesh.geometry,
    new THREE.MeshBasicMaterial({ color: 0x1b2228, transparent: true, opacity: 0.9, depthTest: false })
  );
  lensBack.renderOrder = 9;
  scopeGroup.add(lensBack, lensMesh);

  const reticlePanel = createPanel(0.22, 0.22, () => {});
  reticlePanel.position.z = 0.002;
  reticlePanel.material.depthTest = false;
  reticlePanel.renderOrder = 11;
  scopeGroup.add(reticlePanel);

  function paintReticle() {
    reticlePanel.userData.repintar((ctx, w) => {
      const c = w / 2;
      const r = w / 2 - 4;
      ctx.lineWidth = 12;
      ctx.strokeStyle = '#111';
      ctx.beginPath();
      ctx.arc(c, c, r - 6, 0, Math.PI * 2);
      ctx.stroke();

      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ff3b30';
      ctx.beginPath();
      ctx.moveTo(c - r * 0.9, c);
      ctx.lineTo(c - r * 0.12, c);
      ctx.moveTo(c + r * 0.12, c);
      ctx.lineTo(c + r * 0.9, c);
      ctx.moveTo(c, c - r * 0.9);
      ctx.lineTo(c, c - r * 0.12);
      ctx.moveTo(c, c + r * 0.12);
      ctx.lineTo(c, c + r * 0.9);
      ctx.stroke();

      ctx.fillStyle = '#ff3b30';
      ctx.beginPath();
      ctx.arc(c, c, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = `900 ${0.03 * PX_PER_M}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(`×${zoom}`, c, c + r * 0.62);
      drawText(ctx, `×${zoom}`, c, c + r * 0.62, 0.03 * PX_PER_M, '#ffffff', { peso: 900 });
    });
  }
  reticlePanel.scale.setScalar(2 / 0.22);
  scopeGroup.scale.setScalar(SCOPE_RADIUS);
  paintReticle();

  function setZoom(next) {
    if (next === zoom) return;
    zoom = next;
    if (zoom > 1) lastZoom = zoom;
    paintReticle();
    sfx.toque();
  }

  const headPos = new THREE.Vector3();
  const headQuat = new THREE.Quaternion();
  const headScale = new THREE.Vector3();

  const getMainCtrl = () =>
    controles.find((c) => c.userData.fuente && !c.userData.fuente.hand && c.userData.fuente.handedness === 'right') ||
    controles.find((c) => c.userData.fuente && !c.userData.fuente.hand);

  const labelPanel = createPanel(0.2, 0.035, () => {});
  labelPanel.material.depthTest = false;
  labelPanel.renderOrder = 8;
  labelPanel.position.set(0, 0.075, 0.02);

  let lastLabel = '';
  let toast = null;
  let toastUntil = 0;

  function syncLabel(ctrl) {
    const text =
      toast && performance.now() < toastUntil
        ? toast
        : `${WEAPONS[currentWeapon].nombre}${grenadesUnlocked ? ` · granadas ${juego.granadas()}` : ''}${laserOn ? '' : ' · láser no'}`;
    if (text === lastLabel) return;
    lastLabel = text;
    const isToast = Boolean(toast && performance.now() < toastUntil);
    labelPanel.userData.repintar((ctx, w, h) => {
      ctx.fillStyle = isToast ? 'rgba(76,196,106,0.92)' : 'rgba(27,26,23,0.82)';
      ctx.beginPath();
      ctx.roundRect(2, 2, w - 4, h - 4, 12);
      ctx.fill();
      drawText(ctx, text, w / 2, h / 2 + 2, 0.017 * PX_PER_M, isToast ? '#10240f' : '#f2ede3', { peso: 800, max: w - 16 });
    });
    if (labelPanel.parent !== ctrl) ctrl.add(labelPanel);
  }

  function showToast(msg) {
    toast = msg;
    toastUntil = performance.now() + 3500;
    sfx.meta?.();
  }

  const laserGeo = new THREE.CylinderGeometry(0.0016, 0.0016, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5);
  const laserMat = new THREE.MeshBasicMaterial({ color: 0xe0483c, transparent: true, opacity: 0.55, depthWrite: false });
  const dotGeo = new THREE.SphereGeometry(0.01, 10, 8);
  const dotMat = new THREE.MeshBasicMaterial({ color: 0xff6b5c });

  const forwardOf = (ctrl) => new THREE.Vector3(0, 0, -1).applyQuaternion(ctrl.getWorldQuaternion(new THREE.Quaternion()));

  session.alApretar = (ctrl) => {
    if (!juego.puedeTirar() || !ctrl.userData.fuente || ctrl.userData.fuente.hand || ctrl !== getMainCtrl()) return false;
    if (currentWeapon === 'escopeta') {
      const origin = ctrl.getWorldPosition(new THREE.Vector3());
      const dir = forwardOf(ctrl);
      const hits = session
        .objetos(juego.objetivo)
        .map((item) => {
          const p = item.obj.getWorldPosition(new THREE.Vector3());
          return { id: item.id, p, a: dir.angleTo(p.clone().sub(origin)) };
        })
        .filter((x) => x.a < SHOTGUN_CONE)
        .sort((a, b) => a.a - b.a)
        .slice(0, 3);

      for (let i = 0; i < 5; i++) {
        const spread = dir
          .clone()
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12))
          .normalize();
        juego.tiro(origin, origin.clone().addScaledVector(spread, 5));
      }
      (sfx.escopeta || sfx.disparo)();
      if (!hits.length) {
        session.alGatilloLibre?.(ctrl.userData.fuente);
        return true;
      }
      for (const h of hits) session.tocar(h.id, ctrl.userData.fuente, h.p);
      return true;
    }
    if (currentWeapon === 'automatica') {
      ctrl.userData.rafaga = true;
      ctrl.userData.proximo = 0;
      return true;
    }
    return false;
  };

  session.alSoltar = (ctrl) => {
    ctrl.userData.rafaga = false;
  };

  session.alAgarrar = (ctrl) => {
    if (!grenadesUnlocked || !juego.puedeTirar() || !ctrl.userData.fuente || ctrl.userData.fuente.hand) return;
    if (!juego.usarGranada()) {
      sfx.toque();
      return;
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.035, 12, 10),
      new THREE.MeshLambertMaterial({ color: 0x5b8a4a })
    );
    mesh.position.copy(ctrl.getWorldPosition(new THREE.Vector3()));
    escena.add(mesh);
    flyingGrenades.push({
      m: mesh,
      v: forwardOf(ctrl).multiplyScalar(7).add(new THREE.Vector3(0, 2, 0)),
      t: 0,
      fuente: ctrl.userData.fuente
    });
    sfx.toque();
    lastLabel = '';
  };

  function cycleWeapon() {
    const list = unlockedWeapons(juego.total());
    currentWeapon = list[(list.indexOf(currentWeapon) + 1) % list.length];
    for (const c of controles) c.userData.rafaga = false;
    lastLabel = '';
    sfx.toque();
  }

  function cada(dt = 0.016) {
    const now = performance.now();
    const total = juego.total();
    for (const w of unlockedWeapons(total)) {
      if (!knownWeapons.includes(w)) {
        knownWeapons.push(w);
        showToast(`¡Nueva: ${WEAPONS[w].nombre}! Botón B`);
      }
    }
    if (!grenadesUnlocked && total >= GRENADE_UNLOCK_AT) {
      grenadesUnlocked = true;
      showToast('¡Granadas! Botón de agarre');
    }

    for (const ctrl of controles) {
      const src = ctrl.userData.fuente;
      const isCtrl = Boolean(src && !src.hand);
      if (isCtrl && (!ctrl.userData.arma || ctrl.userData.tipoArma !== currentWeapon)) {
        if (ctrl.userData.arma) ctrl.remove(ctrl.userData.arma);
        ctrl.userData.arma = buildWeaponMesh(currentWeapon);
        ctrl.userData.tipoArma = currentWeapon;
        ctrl.add(ctrl.userData.arma);
      }
      if (ctrl.userData.arma) ctrl.userData.arma.visible = isCtrl;

      if (!ctrl.userData.laser) {
        ctrl.userData.laser = new THREE.Mesh(laserGeo, laserMat);
        ctrl.add(ctrl.userData.laser);
        ctrl.userData.puntoLaser = new THREE.Mesh(dotGeo, dotMat);
        escena.add(ctrl.userData.puntoLaser);
      }

      const showLaser = isCtrl && laserOn && renderer.xr.isPresenting;
      ctrl.userData.laser.visible = showLaser;
      ctrl.userData.linea.material.opacity = showLaser ? 0 : 0.8;

      if (showLaser) {
        const aim = session.apuntar(ctrl);
        const orig = ctrl.getWorldPosition(new THREE.Vector3());
        const dist = aim ? aim.punto.distanceTo(orig) : 12;
        ctrl.userData.laser.scale.set(1, 1, dist);
        ctrl.userData.puntoLaser.visible = Boolean(aim);
        if (aim) ctrl.userData.puntoLaser.position.copy(aim.punto);
      } else {
        ctrl.userData.puntoLaser.visible = false;
      }

      if (ctrl.userData.rafaga && juego.puedeTirar() && now >= ctrl.userData.proximo) {
        ctrl.userData.proximo = now + AUTO_INTERVAL * 1000;
        const aim = session.apuntar(ctrl);
        sfx.disparo();
        if (aim && juego.objetivo(aim.id)) session.tocar(aim.id, src, aim.punto);
        else session.alGatilloLibre?.(src);
      }
    }

    const floorY = juego.piso();
    for (let i = flyingGrenades.length - 1; i >= 0; i--) {
      const gr = flyingGrenades[i];
      gr.t += dt;
      gr.v.y -= 9.8 * dt;
      gr.m.position.addScaledVector(gr.v, dt);
      gr.m.rotation.x += dt * 8;
      if (gr.t > 1.2 || (floorY !== null && gr.m.position.y < floorY + 0.04)) {
        juego.explotar(gr.m.position.clone(), gr.fuente);
        escena.remove(gr.m);
        gr.m.geometry.dispose();
        gr.m.material.dispose();
        flyingGrenades.splice(i, 1);
      }
    }

    const mainCtrl = getMainCtrl();
    const mainSrc = mainCtrl?.userData.fuente;
    if (mainCtrl) syncLabel(mainCtrl);
    labelPanel.visible = Boolean(mainCtrl && renderer.xr.isPresenting);

    for (const ctrl of controles) {
      const src = ctrl.userData.fuente;
      if (!src || !src.gamepad || src.hand) continue;
      const btn5 = Boolean(src.gamepad.buttons[5]?.pressed);
      if (src.handedness === 'left') {
        if (btn5 && !btnYLatch) {
          laserOn = !laserOn;
          juego.guardarLaser?.(laserOn);
          sfx.toque();
          lastLabel = '';
        }
        btnYLatch = btn5;
      } else {
        if (btn5 && !btnBLatch) cycleWeapon();
        btnBLatch = btn5;
      }
    }

    if (mainSrc?.gamepad) {
      const ay = mainSrc.gamepad.axes.length >= 4 ? mainSrc.gamepad.axes[3] : 0;
      if (stickLatch === 0 && Math.abs(ay) > 0.6) {
        stickLatch = Math.sign(ay);
        const idx = ZOOM_LEVELS.indexOf(zoom);
        setZoom(ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, idx - stickLatch))]);
      } else if (Math.abs(ay) < 0.3) {
        stickLatch = 0;
      }
      const btn4 = Boolean(mainSrc.gamepad.buttons[4]?.pressed);
      if (btn4 && !btnALatch) setZoom(zoom > 1 ? 1 : lastZoom);
      btnALatch = btn4;
    }

    const scopeActive = zoom > 1 && Boolean(mainCtrl) && renderer.xr.isPresenting;
    scopeGroup.visible = scopeActive;
    if (!scopeActive) return;

    renderer.xr.getCamera().matrixWorld.decompose(headPos, headQuat, headScale);
    const aim = session.apuntar(mainCtrl);
    const cPos = mainCtrl.getWorldPosition(new THREE.Vector3());
    const cDir = forwardOf(mainCtrl);
    const targetDir = (aim ? aim.punto : cPos.clone().addScaledVector(cDir, 15)).clone().sub(headPos).normalize();

    scopeGroup.position.copy(headPos).addScaledVector(targetDir, SCOPE_DIST);
    scopeGroup.lookAt(headPos);

    const halfAngle = Math.atan(SCOPE_RADIUS / SCOPE_DIST) / zoom;
    scopeCam.position.copy(headPos);
    scopeCam.up.set(0, 1, 0);
    scopeCam.lookAt(headPos.clone().add(targetDir));
    scopeCam.fov = (2 * halfAngle) / DEG;
    scopeCam.updateProjectionMatrix();

    scopeGroup.visible = false;
    for (const c of controles) if (c.userData.arma) c.userData.arma.visible = false;
    const prevXR = renderer.xr.enabled;
    const prevRT = renderer.getRenderTarget();
    const prevCol = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    renderer.xr.enabled = false;
    renderer.setRenderTarget(scopeRT);
    renderer.setClearColor(0, 0);
    renderer.clear();
    renderer.render(escena, scopeCam);
    renderer.xr.enabled = prevXR;
    renderer.setRenderTarget(prevRT);
    renderer.setClearColor(prevCol, prevAlpha);
    scopeGroup.visible = true;
    for (const c of controles) if (c.userData.arma) c.userData.arma.visible = Boolean(c.userData.fuente && !c.userData.fuente.hand);
  }

  return {
    cada,
    zoom: setZoom,
    cambiarArma: cycleWeapon,
    estado: () => ({ zoom, tipo: currentWeapon, laser: laserOn, conGranadas: grenadesUnlocked, desbloqueadas: unlockedWeapons(juego.total()) }),
    cerrar() {
      escena.remove(scopeGroup);
      scopeRT.dispose();
      for (const c of controles) {
        if (c.userData.puntoLaser) escena.remove(c.userData.puntoLaser);
        if (c.userData.arma) c.remove(c.userData.arma);
        if (c.userData.laser) c.remove(c.userData.laser);
        c.userData.arma = c.userData.laser = c.userData.puntoLaser = null;
        c.userData.linea.material.opacity = 0.8;
      }
      labelPanel.removeFromParent();
      for (const gr of flyingGrenades) escena.remove(gr.m);
      session.alApretar = session.alSoltar = session.alAgarrar = null;
    }
  };
}
