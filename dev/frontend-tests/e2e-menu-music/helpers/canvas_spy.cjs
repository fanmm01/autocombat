/**
 * CanvasRenderingContext2D Spy:
 * - Tracks ctx.save() / ctx.restore() stack balance (underflows + leaked saves).
 * - Tracks 2D affine transforms so fillText(text, x, y) logs virtual & client coordinates.
 * - Tracks draw operations per frame for opaque-box MiniGame canvas testing.
 */

function createCanvas2DSpy(targetCtx, options = {}) {
  const getDpr = typeof options.getDpr === 'function' ? options.getDpr : () => options.dpr || 1;
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let depth = 0;
  let maxDepth = 0;
  let underflows = 0;
  let saveCalls = 0;
  let restoreCalls = 0;
  let zeroCrossings = 0;
  let frameCount = 0;
  let currentTexts = [];
  let lastCompletedTexts = [];
  const allTexts = [];
  const drawStats = { fillRect: 0, strokeRect: 0, fillText: 0, drawImage: 0, save: 0, restore: 0 };

  const mult = (m1, m2) => [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];

  const applyPt = (m, x, y) => ({
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  });

  const state = {
    get depth() {
      return depth;
    },
    get maxDepth() {
      return maxDepth;
    },
    get underflows() {
      return underflows;
    },
    get saveCalls() {
      return saveCalls;
    },
    get restoreCalls() {
      return restoreCalls;
    },
    get zeroCrossings() {
      return zeroCrossings;
    },
    get frameCount() {
      return frameCount;
    },
    get drawStats() {
      return { ...drawStats };
    },
    getFrameTexts() {
      return lastCompletedTexts.length > 0 ? lastCompletedTexts : currentTexts;
    },
    getAllTexts() {
      return allTexts;
    },
    findText(matcher) {
      const list = state.getFrameTexts();
      if (typeof matcher === 'string') {
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].text === matcher) return list[i];
        }
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].text.includes(matcher)) return list[i];
        }
        return null;
      }
      if (matcher instanceof RegExp) {
        for (let i = list.length - 1; i >= 0; i--) {
          if (matcher.test(list[i].text)) return list[i];
        }
      }
      return null;
    },
    resetStats() {
      underflows = 0;
      saveCalls = 0;
      restoreCalls = 0;
      zeroCrossings = 0;
      maxDepth = depth;
      currentTexts = [];
      lastCompletedTexts = [];
      allTexts.length = 0;
    },
    isBalanced() {
      return underflows === 0 && depth === 0 && saveCalls === restoreCalls;
    },
  };

  const proxy = new Proxy(targetCtx, {
    get(target, prop) {
      if (prop === '__spy') return state;

      if (prop === 'save') {
        return function spySave() {
          if (depth === 0) {
            currentTexts = [];
          }
          stack.push([...matrix]);
          depth += 1;
          saveCalls += 1;
          drawStats.save += 1;
          if (depth > maxDepth) maxDepth = depth;
          return typeof target.save === 'function' ? target.save.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'restore') {
        return function spyRestore() {
          restoreCalls += 1;
          drawStats.restore += 1;
          if (depth <= 0) {
            underflows += 1;
          } else {
            depth -= 1;
            matrix = stack.pop() || [1, 0, 0, 1, 0, 0];
            if (depth === 0) {
              zeroCrossings += 1;
              frameCount += 1;
              lastCompletedTexts = currentTexts.slice();
            }
          }
          return typeof target.restore === 'function' ? target.restore.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'translate') {
        return function spyTranslate(tx, ty) {
          matrix = mult(matrix, [1, 0, 0, 1, Number(tx) || 0, Number(ty) || 0]);
          return typeof target.translate === 'function' ? target.translate.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'scale') {
        return function spyScale(sx, sy) {
          matrix = mult(matrix, [Number(sx) || 1, 0, 0, Number(sy) || 1, 0, 0]);
          return typeof target.scale === 'function' ? target.scale.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'transform') {
        return function spyTransform(a, b, c, d, e, f) {
          matrix = mult(matrix, [a, b, c, d, e, f]);
          return typeof target.transform === 'function' ? target.transform.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'setTransform') {
        return function spySetTransform(a, b, c, d, e, f) {
          if (typeof a === 'number') {
            matrix = [a, b, c, d, e, f];
          }
          return typeof target.setTransform === 'function' ? target.setTransform.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'resetTransform') {
        return function spyResetTransform() {
          matrix = [1, 0, 0, 1, 0, 0];
          return typeof target.resetTransform === 'function' ? target.resetTransform.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'fillText') {
        return function spyFillText(text, rawX, rawY) {
          drawStats.fillText += 1;
          const pt = applyPt(matrix, Number(rawX) || 0, Number(rawY) || 0);
          const dpr = getDpr() || 1;
          const entry = {
            text: String(text),
            rawX: Number(rawX) || 0,
            rawY: Number(rawY) || 0,
            canvasX: pt.x,
            canvasY: pt.y,
            clientX: pt.x / dpr,
            clientY: pt.y / dpr,
            align: target.textAlign || 'start',
            baseline: target.textBaseline || 'alphabetic',
            frame: frameCount,
          };
          currentTexts.push(entry);
          allTexts.push(entry);
          return typeof target.fillText === 'function' ? target.fillText.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'fillRect') {
        return function spyFillRect() {
          drawStats.fillRect += 1;
          return typeof target.fillRect === 'function' ? target.fillRect.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'strokeRect') {
        return function spyStrokeRect() {
          drawStats.strokeRect += 1;
          return typeof target.strokeRect === 'function' ? target.strokeRect.apply(target, arguments) : undefined;
        };
      }

      if (prop === 'drawImage') {
        return function spyDrawImage() {
          drawStats.drawImage += 1;
          return typeof target.drawImage === 'function' ? target.drawImage.apply(target, arguments) : undefined;
        };
      }

      const val = target[prop];
      if (typeof val === 'function') {
        return val.bind(target);
      }
      return val;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });

  return { ctx: proxy, spy: state };
}

function createVirtualCanvas2DContext() {
  const noop = () => {};
  return {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '14px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    lineCap: 'butt',
    lineJoin: 'miter',
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    setLineDash: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    fillText: noop,
    strokeText: noop,
    drawImage: noop,
    measureText: (s) => ({ width: String(s).length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
}

module.exports = {
  createCanvas2DSpy,
  createVirtualCanvas2DContext,
};
