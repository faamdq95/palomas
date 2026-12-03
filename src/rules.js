// Reglas de rondas, dificultad por nivel y puntaje de ¡Fuera palomas!

export const VERSION_LABEL = 'Versión 9 · Vite Modular';

export const POINTS_BY_KIND = {
  posada: 1,
  volando: 2,
  picada: 3,
  palomon: 5
};

export function levelConfig(level) {
  const i = Math.max(0, level - 1);
  return {
    n: level,
    meta: 8 + 4 * i,
    cada: Math.max(0.6, 1.5 - 0.15 * i),
    posada: Math.max(2.6, 6 - 0.6 * i),
    pajaritos: Math.min(0.38, 0.16 + 0.05 * i),
    palomon: 0.06,
    picada: Math.min(0.25, 0.1 * i)
  };
}

export function createMatch(level, { ronda = 60, meta } = {}) {
  const reglas = levelConfig(level);
  if (meta) reglas.meta = meta;

  const datos = {
    nivel: level,
    meta: reglas.meta,
    tiempo: ronda,
    palomas: 0,
    puntos: 0,
    racha: 0,
    mejorRacha: 0,
    vidas: 3,
    escapadas: 0,
    pajaritos: 0,
    disparos: 0,
    aciertos: 0,
    fin: null
  };

  return {
    reglas,
    datos,
    terminada: () => datos.fin !== null,
    pasar(dt) {
      if (datos.fin) return;
      datos.tiempo = Math.max(0, datos.tiempo - dt);
      if (datos.tiempo === 0) {
        datos.fin = datos.palomas >= datos.meta ? 'gano' : 'palomas';
      }
    },
    errado() {
      if (datos.fin) return;
      datos.disparos++;
      datos.racha = 0;
    },
    paloma(tipo) {
      if (datos.fin) return 0;
      datos.disparos++;
      datos.aciertos++;
      datos.palomas++;
      datos.racha++;
      datos.mejorRacha = Math.max(datos.mejorRacha, datos.racha);
      const pts = (POINTS_BY_KIND[tipo] || 1) * (datos.racha >= 5 ? 2 : 1);
      datos.puntos += pts;
      return pts;
    },
    pajarito() {
      if (datos.fin) return;
      datos.disparos++;
      datos.pajaritos++;
      datos.racha = 0;
      datos.vidas = Math.max(0, datos.vidas - 1);
      if (datos.vidas === 0) datos.fin = 'pajaritos';
    },
    escapo() {
      if (!datos.fin) datos.escapadas++;
    }
  };
}

export function summarizeMatch(datos) {
  if (datos.fin === 'gano') {
    return {
      gano: true,
      titulo: '¡Ganaste!',
      detalle: `Espantaste ${datos.palomas} palomas (la meta era ${datos.meta}).`
    };
  }
  if (datos.fin === 'pajaritos') {
    return {
      gano: false,
      titulo: 'Ganaron los pajaritos',
      detalle: `Le diste a ${datos.pajaritos} pajaritos. ¡A ellos no!`
    };
  }
  return {
    gano: false,
    titulo: 'Ganaron las palomas',
    detalle: `Espantaste ${datos.palomas} de ${datos.meta}. Se escaparon ${datos.escapadas}.`
  };
}
