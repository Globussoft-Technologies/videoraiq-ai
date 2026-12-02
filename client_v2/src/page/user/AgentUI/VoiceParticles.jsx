import { useEffect, useRef } from 'react';

const SIZE = 300;
const POINT_COUNT = 520;
const TILT = 0.35;
const POINTS = Array.from({ length: POINT_COUNT }, (_, index) => {
  const y = 1 - 2 * index / (POINT_COUNT - 1);
  const radius = Math.sqrt(1 - y * y);
  const angle = index * 2.39996;
  return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius, phase: index * 1.618 };
});

export default function VoiceParticles({ phase }) {
  const canvasRef = useRef(null);
  const animationRef = useRef({ time: 0, level: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    if (!context) return;

    const resolution = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = canvas.height = SIZE * resolution;
    context.setTransform(resolution, 0, 0, resolution, 0, 0);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const animation = animationRef.current;
    const cosTilt = Math.cos(TILT);
    const sinTilt = Math.sin(TILT);
    let frameId;
    let previousTime;

    const draw = () => {
      const { time, level } = animation;
      const cos = Math.cos(time * 0.45);
      const sin = Math.sin(time * 0.45);
      const projected = POINTS.map((point) => {
        const x = point.x * cos + point.z * sin;
        const rotatedZ = -point.x * sin + point.z * cos;
        const y = point.y * cosTilt - rotatedZ * sinTilt;
        const z = point.y * sinTilt + rotatedZ * cosTilt;
        return { x, y, z, phase: point.phase };
      }).sort((a, b) => a.z - b.z);

      context.clearRect(0, 0, SIZE, SIZE);
      for (const point of projected) {
        const depth = (point.z + 1) / 2;
        const radius = 98 * (1 + level * 0.22 * Math.sin(time * 6 + point.phase));
        context.globalAlpha = 0.2 + depth * 0.8;
        context.fillStyle = `hsl(${252 + depth * 48} 95% ${42 + depth * 23}%)`;
        context.beginPath();
        context.arc(SIZE / 2 + point.x * radius, SIZE / 2 + point.y * radius, 0.9 + depth * 2.2, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
    };

    const animate = (now) => {
      const delta = previousTime === undefined ? 0 : Math.min((now - previousTime) / 1000, 0.05);
      previousTime = now;
      animation.time += delta;
      const time = animation.time;
      const target = {
        speaking: 0.4 + 0.6 * Math.abs(Math.sin(time * 6.3) * Math.cos(time * 2.7)),
        listening: 0.22 + 0.14 * Math.sin(time * 4),
        thinking: 0.15 + 0.07 * Math.sin(time * 3),
      }[phase] ?? 0.05 + 0.03 * Math.sin(time * 1.5);
      animation.level += (target - animation.level) * (1 - Math.exp(-delta * 9));
      draw();
      frameId = requestAnimationFrame(animate);
    };

    const syncMotion = () => {
      cancelAnimationFrame(frameId);
      previousTime = undefined;
      if (motion.matches) {
        animation.level = 0;
        draw();
      } else {
        frameId = requestAnimationFrame(animate);
      }
    };

    syncMotion();
    motion.addEventListener('change', syncMotion);
    return () => {
      cancelAnimationFrame(frameId);
      motion.removeEventListener('change', syncMotion);
    };
  }, [phase]);

  return <canvas className="agent-voice-particles" ref={canvasRef} aria-hidden="true" />;
}
