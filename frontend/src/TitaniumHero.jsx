import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

function sampleTextPositions(text) {
  const offCanvas = document.createElement('canvas');
  const ctx = offCanvas.getContext('2d');
  const width = 1024;
  const height = 256;
  offCanvas.width = width;
  offCanvas.height = height;

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 135px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = '14px';
  }
  ctx.fillText(text, width / 2, height / 2);

  const imgData = ctx.getImageData(0, 0, width, height).data;
  const positions = [];
  const randoms = [];
  const colors = [];

  // Titanium palette (Natural, Warm Silver, Gunmetal, Specular White)
  const palette = [
    new THREE.Color('#f4f5f7'),
    new THREE.Color('#b8bcc2'),
    new THREE.Color('#8c9096'),
    new THREE.Color('#d6d3cd'),
    new THREE.Color('#ffffff'),
  ];

  const step = 2;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const alpha = imgData[(y * width + x) * 4 + 3];
      if (alpha > 128) {
        const posX = (x - width / 2) * 0.115;
        const posY = -(y - height / 2) * 0.115;
        const posZ = (Math.random() - 0.5) * 1.5;

        positions.push(posX, posY, posZ);
        randoms.push(Math.random(), Math.random(), Math.random());

        const col = palette[Math.floor(Math.random() * palette.length)];
        colors.push(col.r, col.g, col.b);
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    randoms: new Float32Array(randoms),
    colors: new Float32Array(colors),
  };
}

export default function TitaniumHero({ onEnterConsole }) {
  const wrapperRef = useRef(null);
  const canvasRef = useRef(null);
  const titleRef = useRef(null);
  const hintRef = useRef(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    const heroText = titleRef.current;
    const scrollHint = hintRef.current;
    if (!wrapper || !canvas || !heroText) return;

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.z = 120;

    const { positions, randoms, colors } = sampleTextPositions('ASTERISK');

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aRandom', new THREE.BufferAttribute(randoms, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0.0 },
        uTime: { value: 0.0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      },
      vertexShader: `
        attribute vec3 aRandom;
        attribute vec3 aColor;
        uniform float uProgress;
        uniform float uTime;
        uniform float uPixelRatio;

        varying vec3 vColor;
        varying float vSparkle;
        varying float vAlpha;

        vec3 getDispersion(vec3 pos, vec3 rnd, float progress) {
          float stagger = smoothstep(0.0, 0.45, progress + (rnd.x - 0.5) * 0.25);
          float spread = pow(stagger, 1.6);

          vec3 dir = vec3(
            (rnd.x - 0.42) * 85.0 + sin(pos.y * 0.25 + rnd.y * 6.28) * 18.0,
            (rnd.y - 0.45) * 55.0 + cos(pos.x * 0.15 + rnd.z * 6.28) * 14.0,
            (rnd.z - 0.3) * 70.0
          );

          vec3 drift = vec3(
            sin(uTime * 0.8 + rnd.x * 10.0),
            cos(uTime * 0.7 + rnd.y * 10.0),
            sin(uTime * 0.6 + rnd.z * 10.0)
          ) * 2.5 * spread;

          return pos + dir * spread + drift;
        }

        void main() {
          vColor = aColor;
          vec3 displaced = getDispersion(position, aRandom, uProgress);

          vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
          gl_Position = projectionMatrix * mvPosition;

          float glintWave = sin(uTime * 3.5 + aRandom.x * 40.0 + uProgress * 12.0);
          vSparkle = smoothstep(0.65, 1.0, glintWave);

          float baseSize = mix(2.2, 4.8 * aRandom.y + 1.5, uProgress);
          gl_PointSize = (baseSize * uPixelRatio) * (95.0 / -mvPosition.z);

          float fadeIn = smoothstep(0.0, 0.08, uProgress);
          float fadeOut = 1.0 - smoothstep(0.75, 1.0, uProgress);
          vAlpha = fadeIn * fadeOut;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vSparkle;
        varying float vAlpha;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float dist = length(uv);
          if (dist > 0.5) discard;

          float core = smoothstep(0.5, 0.05, dist);
          vec3 finalColor = mix(vColor, vec3(1.0, 0.99, 0.97), vSparkle * 0.85);
          float alpha = core * vAlpha * (0.55 + vSparkle * 0.45);

          gl_FragColor = vec4(finalColor, alpha);
        }
      `,
    });

    const particleSystem = new THREE.Points(geometry, material);
    scene.add(particleSystem);

    const tl = gsap.timeline({
      scrollTrigger: {
        trigger: wrapper,
        start: 'top top',
        end: 'bottom bottom',
        scrub: 1.2,
      },
    });

    tl.to(
      heroText,
      {
        opacity: 0,
        scale: 1.04,
        filter: 'blur(6px)',
        duration: 0.18,
        ease: 'power2.in',
      },
      0
    );

    if (scrollHint) {
      tl.to(
        scrollHint,
        {
          opacity: 0,
          y: 12,
          duration: 0.14,
          ease: 'power2.in',
        },
        0
      );
    }

    tl.to(
      material.uniforms.uProgress,
      {
        value: 1.0,
        duration: 1.0,
        ease: 'power1.inOut',
      },
      0
    );

    const clock = new THREE.Clock();
    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      material.uniforms.uTime.value = clock.getElapsedTime();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      material.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio, 2);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      tl.scrollTrigger?.kill();
      tl.kill();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <section className="hero-wrapper" ref={wrapperRef}>
      <div className="sticky-stage">
        <h1 className="titanium-title" ref={titleRef}>
          ASTERISK
        </h1>
        <canvas className="dust-canvas" ref={canvasRef} />
        <div className="hero-scroll-hint" ref={hintRef}>
          <span>Autonomous Banking Fraud &amp; Compliance Platform</span>
          <button type="button" className="hero-enter-btn" onClick={onEnterConsole}>
            Scroll or Enter Analyst Console ↓
          </button>
        </div>
      </div>
    </section>
  );
}
