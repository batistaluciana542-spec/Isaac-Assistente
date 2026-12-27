        (function () {
            const canvas = document.getElementById('energyCanvas');
            const ctx = canvas.getContext('2d', { alpha: false });

            let width = 0;
            let height = 0;
            let centerX = 0;
            let centerY = 0;
            let baseRadius = 0;
            let dpr = 1;

            let time = 0;
            let lastTimestamp = 0;

            // Paleta cromática suavizada para os filamentos externos
            const palette = [
                { h: 186, s: 88, l: 42 }, // Ciano profundo
                { h: 215, s: 90, l: 44 }, // Azul elétrico suave
                { h: 268, s: 85, l: 46 }, // Violeta cósmico
                { h: 318, s: 88, l: 44 }, // Magenta plasma
                { h: 42,  s: 88, l: 44 }  // Dourado âmbar
            ];

            // Sprites offscreen pré-renderizados para 60 FPS
            let auraSprite = null;
            let irisBaseSprite = null;
            let irisRunesSprite = null;
            let sparkSprite = null;
            let goldSparkSprite = null;

            // Controle de interação do ponteiro
            const pointer = {
                x: 0,
                y: 0,
                active: false,
                timeout: null,
                surgeEnergy: 0
            };

            // Estado avançado do Olho Cósmico
            const eye = {
                lookX: 0,
                lookY: 0,
                velX: 0,
                velY: 0,
                targetX: 0,
                targetY: 0,
                nextGazeEvent: 1.0,
                microSaccadeTimer: 0,
                microOffsetX: 0,
                microOffsetY: 0,
                blinkState: 'open', // 'open' | 'closing' | 'closed' | 'opening'
                blinkAmount: 0,
                blinkTimer: 0,
                nextBlink: 2.6,
                doubleBlinkPending: false,
                pupilScale: 0.35,
                targetPupilScale: 0.35,
                innerRingAngle: 0,
                outerRingAngle: 0
            };

            const FILAMENT_COUNT = 78;
            const SPORE_COUNT = 55;
            const filaments = [];
            const spores = [];
            const shockwaves = [];

            /**
             * Gera os sprites offscreen em alta resolução
             */
            function createSprites() {
                // 1. Aura volumétrica externa (luminosidade suavizada)
                const auraSize = 512;
                auraSprite = document.createElement('canvas');
                auraSprite.width = auraSize;
                auraSprite.height = auraSize;
                const aCtx = auraSprite.getContext('2d');
                const aHalf = auraSize / 2;

                const auraGrad = aCtx.createRadialGradient(aHalf, aHalf, 0, aHalf, aHalf, aHalf);
                auraGrad.addColorStop(0.0, 'rgba(90, 210, 255, 0.28)');
                auraGrad.addColorStop(0.22, 'rgba(30, 120, 235, 0.16)');
                auraGrad.addColorStop(0.48, 'rgba(130, 45, 220, 0.08)');
                auraGrad.addColorStop(0.75, 'rgba(195, 35, 145, 0.03)');
                auraGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
                aCtx.fillStyle = auraGrad;
                aCtx.fillRect(0, 0, auraSize, auraSize);

                // 2. Íris Cósmica Base (brilho intenso preservado no centro)
                const irisSize = 512;
                irisBaseSprite = document.createElement('canvas');
                irisBaseSprite.width = irisSize;
                irisBaseSprite.height = irisSize;
                const iCtx = irisBaseSprite.getContext('2d');
                const iHalf = irisSize / 2;

                const irisGrad = iCtx.createRadialGradient(iHalf, iHalf, iHalf * 0.22, iHalf, iHalf, iHalf * 0.96);
                irisGrad.addColorStop(0.0, '#ffea85');
                irisGrad.addColorStop(0.18, '#ff9d2e');
                irisGrad.addColorStop(0.42, '#00e5ff');
                irisGrad.addColorStop(0.72, '#4338ca');
                irisGrad.addColorStop(0.92, '#1e1b4b');
                irisGrad.addColorStop(1.0, '#020617');
                iCtx.fillStyle = irisGrad;
                iCtx.beginPath();
                iCtx.arc(iHalf, iHalf, iHalf * 0.96, 0, Math.PI * 2);
                iCtx.fill();

                // Estriações radiais detalhadas da íris
                iCtx.save();
                iCtx.translate(iHalf, iHalf);
                iCtx.globalCompositeOperation = 'lighter';
                const fiberCount = 140;
                for (let i = 0; i < fiberCount; i++) {
                    const angle = (i / fiberCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.03;
                    const innerR = iHalf * (0.26 + Math.random() * 0.08);
                    const outerR = iHalf * (0.72 + Math.random() * 0.22);
                    const wave = (Math.random() - 0.5) * 0.12;

                    iCtx.beginPath();
                    iCtx.moveTo(Math.cos(angle) * innerR, Math.sin(angle) * innerR);
                    iCtx.quadraticCurveTo(
                        Math.cos(angle + wave) * ((innerR + outerR) * 0.5),
                        Math.sin(angle + wave) * ((innerR + outerR) * 0.5),
                        Math.cos(angle) * outerR,
                        Math.sin(angle) * outerR
                    );

                    const isGold = i % 3 === 0;
                    iCtx.strokeStyle = isGold
                        ? `rgba(255, 225, 130, ${0.18 + Math.random() * 0.26})`
                        : `rgba(80, 235, 255, ${0.16 + Math.random() * 0.24})`;
                    iCtx.lineWidth = 0.8 + Math.random() * 1.4;
                    iCtx.stroke();
                }
                iCtx.restore();

                // 3. Anéis geométricos internos da íris
                irisRunesSprite = document.createElement('canvas');
                irisRunesSprite.width = irisSize;
                irisRunesSprite.height = irisSize;
                const rCtx = irisRunesSprite.getContext('2d');
                rCtx.translate(iHalf, iHalf);
                rCtx.globalCompositeOperation = 'lighter';

                rCtx.strokeStyle = 'rgba(255, 230, 145, 0.62)';
                rCtx.lineWidth = 1.6;
                rCtx.beginPath();
                rCtx.arc(0, 0, iHalf * 0.56, 0, Math.PI * 2);
                rCtx.stroke();

                const tickCount = 36;
                for (let i = 0; i < tickCount; i++) {
                    const a = (i / tickCount) * Math.PI * 2;
                    const r1 = iHalf * 0.58;
                    const r2 = iHalf * (i % 3 === 0 ? 0.68 : 0.63);
                    rCtx.beginPath();
                    rCtx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
                    rCtx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
                    rCtx.strokeStyle = i % 3 === 0 ? 'rgba(255, 225, 130, 0.72)' : 'rgba(95, 235, 255, 0.48)';
                    rCtx.lineWidth = i % 3 === 0 ? 2.0 : 1.1;
                    rCtx.stroke();
                }
                // 4. Sprite de centelha ciano suavizada
                const sparkSize = 64;
                sparkSprite = document.createElement('canvas');
                sparkSprite.width = sparkSize;
                sparkSprite.height = sparkSize;
                const sCtx = sparkSprite.getContext('2d');
                const sHalf = sparkSize / 2;
                const sGrad = sCtx.createRadialGradient(sHalf, sHalf, 0, sHalf, sHalf, sHalf);
                sGrad.addColorStop(0.0, 'rgba(225, 248, 255, 0.78)');
                sGrad.addColorStop(0.3, 'rgba(70, 200, 245, 0.42)');
                sGrad.addColorStop(0.7, 'rgba(35, 110, 225, 0.12)');
                sGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
                sCtx.fillStyle = sGrad;
                sCtx.fillRect(0, 0, sparkSize, sparkSize);

                // 5. Sprite de centelha dourada/magenta suavizada
                goldSparkSprite = document.createElement('canvas');
                goldSparkSprite.width = sparkSize;
                goldSparkSprite.height = sparkSize;
                const gCtx = goldSparkSprite.getContext('2d');
                const gGrad = gCtx.createRadialGradient(sHalf, sHalf, 0, sHalf, sHalf, sHalf);
                gGrad.addColorStop(0.0, 'rgba(255, 238, 195, 0.78)');
                gGrad.addColorStop(0.3, 'rgba(235, 155, 65, 0.42)');
                gGrad.addColorStop(0.7, 'rgba(195, 45, 155, 0.12)');
                gGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
                gCtx.fillStyle = gGrad;
                gCtx.fillRect(0, 0, sparkSize, sparkSize);
            }

            /**
             * Ajusta o canvas para ocupar 100% da tela com suporte a Retina/HiDPI
             */
            function resize() {
                width = window.innerWidth;
                height = window.innerHeight;
                dpr = Math.min(window.devicePixelRatio || 1, 2);

                canvas.width = Math.floor(width * dpr);
                canvas.height = Math.floor(height * dpr);
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

                centerX = width * 0.5;
                centerY = height * 0.5;

                const minDim = Math.min(width, height);
                baseRadius = Math.max(38, Math.min(minDim * 0.135, 108));
            }

            /**
             * Inicializa filamentos e partículas ambientais
             */
            function initEntities() {
                filaments.length = 0;
                const goldenAngle = Math.PI * (3 - Math.sqrt(5));

                for (let i = 0; i < FILAMENT_COUNT; i++) {
                    const baseAngle = (i * goldenAngle) % (Math.PI * 2);
                    const c1 = palette[Math.floor(Math.random() * palette.length)];
                    const c2 = palette[Math.floor(Math.random() * palette.length)];

                    filaments.push({
                        baseAngle: baseAngle,
                        lengthRatio: 1.6 + Math.random() * 2.1,
                        thickness: 0.75 + Math.random() * 1.45,
                        waveFreq1: 0.9 + Math.random() * 1.3,
                        waveFreq2: 1.7 + Math.random() * 1.8,
                        phase1: Math.random() * Math.PI * 2,
                        phase2: Math.random() * Math.PI * 2,
                        amp1: 0.22 + Math.random() * 0.30,
                        amp2: 0.28 + Math.random() * 0.36,
                        colorA: c1,
                        colorB: c2,
                        colorMixPhase: Math.random() * Math.PI * 2,
                        colorSpeed: 0.4 + Math.random() * 0.8,
                        glowPhase: Math.random() * Math.PI * 2,
                        glowSpeed: 1.2 + Math.random() * 2.6,
                        pulseProgress: Math.random(),
                        pulseSpeed: 0.22 + Math.random() * 0.45,
                        pulseActive: Math.random() > 0.35
                    });                }

                spores.length = 0;
                for (let i = 0; i < SPORE_COUNT; i++) {
                    spores.push(createSpore(true));
                }
            }

            function createSpore(randomRadius) {
                const angle = Math.random() * Math.PI * 2;
                const minR = baseRadius * 1.15;
                const maxR = Math.max(width, height) * 0.55;
                const dist = randomRadius
                    ? minR + Math.random() * (maxR - minR)
                    : minR + Math.random() * baseRadius * 0.6;

                return {
                    angle: angle,
                    dist: dist,
                    orbitSpeed: (Math.random() > 0.5 ? 1 : -1) * (0.04 + Math.random() * 0.14),
                    driftSpeed: 6 + Math.random() * 18,
                    size: 1.1 + Math.random() * 2.2,
                    phase: Math.random() * Math.PI * 2,
                    isGold: Math.random() > 0.55
                };
            }

            /**
             * Calcula ponto numa curva de Bézier cúbica
             */
            function getCubicBezierPoint(t, p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y) {
                const u = 1 - t;
                const tt = t * t;
                const uu = u * u;
                const uuu = uu * u;
                const ttt = tt * t;

                return {
                    x: uuu * p0x + 3 * uu * t * p1x + 3 * u * tt * p2x + ttt * p3x,
                    y: uuu * p0y + 3 * uu * t * p1y + 3 * u * tt * p2y + ttt * p3y
                };
            }

            /**
             * Atualiza a dinâmica realista do olho (sacadas balísticas, fixação, micro-sacadas e piscar anatômico)
             */
            function updateEye(t, dt) {
                eye.innerRingAngle += dt * 0.32;
                eye.outerRingAngle -= dt * 0.18;

                // 1. Controle do Olhar (Rastreamento ativo vs. Exploração Autônoma)
                if (pointer.active) {
                    const maxDist = Math.min(width, height) * 0.42;
                    const dx = (pointer.x - centerX) / maxDist;
                    const dy = (pointer.y - centerY) / maxDist;
                    const len = Math.hypot(dx, dy);
                    const clamp = len > 1 ? 1 / len : 1;
                    eye.targetX = dx * clamp * 0.48;
                    eye.targetY = dy * clamp * 0.48;
                    eye.targetPupilScale = 0.28 + pointer.surgeEnergy * 0.12;
                    eye.microOffsetX = 0;
                    eye.microOffsetY = 0;
                } else {
                    eye.nextGazeEvent -= dt;

                    if (eye.nextGazeEvent <= 0) {
                        const roll = Math.random();
                        if (roll < 0.72) {
                            // Sacada ampla para olhar ao redor
                            const angle = Math.random() * Math.PI * 2;
                            const dist = 0.18 + Math.pow(Math.random(), 0.75) * 0.34;
                            eye.targetX = Math.cos(angle) * dist;
                            eye.targetY = Math.sin(angle) * dist;
                            eye.nextGazeEvent = 0.9 + Math.random() * 2.4;
                            eye.targetPupilScale = 0.31 + Math.random() * 0.10;
                            eye.microOffsetX = 0;
                            eye.microOffsetY = 0;
                        } else if (roll < 0.90) {
                            // Olhar rápido de inspeção (movimento curto consecutivo)
                            const stepAngle = Math.random() * Math.PI * 2;
                            const stepDist = 0.08 + Math.random() * 0.14;
                            eye.targetX = Math.max(-0.48, Math.min(0.48, eye.targetX + Math.cos(stepAngle) * stepDist));
                            eye.targetY = Math.max(-0.48, Math.min(0.48, eye.targetY + Math.sin(stepAngle) * stepDist));
                            eye.nextGazeEvent = 0.45 + Math.random() * 0.9;
                        } else {
                            // Retorno breve ao centro
                            eye.targetX = (Math.random() - 0.5) * 0.05;
                            eye.targetY = (Math.random() - 0.5) * 0.05;
                            eye.nextGazeEvent = 1.4 + Math.random() * 2.2;
                            eye.targetPupilScale = 0.37;
                        }
                    }

                    // Micro-sacadas durante a fixação
                    eye.microSaccadeTimer -= dt;
                    if (eye.microSaccadeTimer <= 0) {
                        eye.microSaccadeTimer = 0.18 + Math.random() * 0.45;
                        eye.microOffsetX = (Math.random() - 0.5) * 0.022;
                        eye.microOffsetY = (Math.random() - 0.5) * 0.022;
                    }
                }

                // Tremor ocular fisiológico sutil
                const physTremorX = Math.sin(t * 28.0) * 0.0025 + Math.cos(t * 17.0) * 0.002;
                const physTremorY = Math.cos(t * 24.0) * 0.0025 + Math.sin(t * 19.0) * 0.002;

                const finalTargetX = eye.targetX + eye.microOffsetX + physTremorX;
                const finalTargetY = eye.targetY + eye.microOffsetY + physTremorY;

                // Física de mola amortecida para sacadas rápidas e precisas
                const stiffness = pointer.active ? 140 : 210;
                const damping = pointer.active ? 22 : 24;
                const ax = (finalTargetX - eye.lookX) * stiffness - eye.velX * damping;
                const ay = (finalTargetY - eye.lookY) * stiffness - eye.velY * damping;

                eye.velX += ax * dt;
                eye.velY += ay * dt;
                eye.lookX += eye.velX * dt;
                eye.lookY += eye.velY * dt;
                // Dilatação orgânica da pupila
                const desiredPupil = eye.targetPupilScale + Math.sin(t * 1.4) * 0.022 + pointer.surgeEnergy * 0.14;
                eye.pupilScale += (desiredPupil - eye.pupilScale) * (1 - Math.exp(-5.5 * dt));

                // 2. Máquina de Estados de Piscar Realista (Assimétrico: fecha rápido ~65ms, pausa ~32ms, abre suave ~145ms)
                if (eye.blinkState === 'open') {
                    eye.nextBlink -= dt;
                    if (eye.nextBlink <= 0) {
                        eye.blinkState = 'closing';
                        eye.blinkTimer = 0;
                        if (!eye.doubleBlinkPending && Math.random() < 0.22) {
                            eye.doubleBlinkPending = true;
                        }
                    }
                } else if (eye.blinkState === 'closing') {
                    const closeDuration = 0.065;
                    eye.blinkTimer += dt;
                    const p = Math.min(1, eye.blinkTimer / closeDuration);
                    eye.blinkAmount = p * p;
                    if (p >= 1) {
                        eye.blinkState = 'closed';
                        eye.blinkTimer = 0;
                    }
                } else if (eye.blinkState === 'closed') {
                    const holdDuration = 0.032;
                    eye.blinkTimer += dt;
                    eye.blinkAmount = 1;
                    if (eye.blinkTimer >= holdDuration) {
                        eye.blinkState = 'opening';
                        eye.blinkTimer = 0;
                    }
                } else if (eye.blinkState === 'opening') {
                    const openDuration = 0.145;
                    eye.blinkTimer += dt;
                    const p = Math.min(1, eye.blinkTimer / openDuration);
                    const inv = 1 - p;
                    eye.blinkAmount = inv * inv * inv;
                    if (p >= 1) {
                        eye.blinkAmount = 0;
                        eye.blinkState = 'open';
                        if (eye.doubleBlinkPending) {
                            eye.doubleBlinkPending = false;
                            eye.nextBlink = 0.11;
                        } else {
                            eye.nextBlink = 2.6 + Math.random() * 4.2;
                        }
                    }
                }
            }

            /**
             * Desenha anéis orbitais de plasma inclinados ao redor da esfera
             */
            function drawOrbitalRings(t, r) {
                ctx.save();
                ctx.translate(centerX, centerY);
                ctx.globalCompositeOperation = 'lighter';

                const rings = [
                    { rx: r * 1.48, ry: r * 0.44, rot: 0.35 + Math.sin(t * 0.25) * 0.12, speed: 0.65, color: '60, 195, 240', alpha: 0.22 },
                    { rx: r * 1.72, ry: r * 0.52, rot: -0.58 + Math.cos(t * 0.2) * 0.14, speed: -0.45, color: '175, 75, 235', alpha: 0.18 },
                    { rx: r * 1.28, ry: r * 0.38, rot: 1.15 + Math.sin(t * 0.3) * 0.1, speed: 0.85, color: '235, 175, 85', alpha: 0.16 }
                ];

                for (let i = 0; i < rings.length; i++) {
                    const ring = rings[i];
                    ctx.save();
                    ctx.rotate(ring.rot);

                    ctx.beginPath();
                    ctx.ellipse(0, 0, ring.rx, ring.ry, 0, 0, Math.PI * 2);
                    ctx.strokeStyle = `rgba(${ring.color}, ${ring.alpha * 0.32})`;
                    ctx.lineWidth = 1.0;
                    ctx.stroke();

                    const startA = t * ring.speed;
                    ctx.beginPath();
                    ctx.ellipse(0, 0, ring.rx, ring.ry, 0, startA, startA + Math.PI * 0.55);
                    ctx.strokeStyle = `rgba(${ring.color}, ${ring.alpha})`;
                    ctx.lineWidth = 1.8;
                    ctx.stroke();

                    const dotX = Math.cos(startA + Math.PI * 0.55) * ring.rx;
                    const dotY = Math.sin(startA + Math.PI * 0.55) * ring.ry;
                    ctx.drawImage(sparkSprite, dotX - 8, dotY - 8, 16, 16);

                    ctx.restore();
                }

                ctx.restore();
            }

            /**
             * Desenha os 78 filamentos ondulantes com pulsos viajantes
             */
            function drawFilaments(t, dt) {
                const maxLen = Math.min(width, height) * 0.46;
                const globalSwirl = t * 0.08;
                const surgeBoost = 1 + pointer.surgeEnergy * 0.35;

                ctx.globalCompositeOperation = 'lighter';
                ctx.lineCap = 'round';

                for (let i = 0; i < FILAMENT_COUNT; i++) {
                    const f = filaments[i];

                    const glowWave = 0.5 + 0.5 * Math.sin(t * f.glowSpeed + f.glowPhase);
                    const secondarySpark = Math.pow(0.5 + 0.5 * Math.sin(t * (f.glowSpeed * 2.1) + f.phase1), 4);
                    const intensity = Math.min(1, (0.08 + glowWave * 0.42 + secondarySpark * 0.32) * surgeBoost);

                    const mix = 0.5 + 0.5 * Math.sin(t * f.colorSpeed + f.colorMixPhase);
                    const hue = f.colorA.h + (f.colorB.h - f.colorA.h) * mix;
                    const sat = f.colorA.s + (f.colorB.s - f.colorA.s) * mix;
                    const light = f.colorA.l + (f.colorB.l - f.colorA.l) * mix;

                    const angle = f.baseAngle + globalSwirl + Math.sin(t * 0.35 + f.phase1) * 0.14;
                    const cosA = Math.cos(angle);
                    const sinA = Math.sin(angle);
                    const perpX = -sinA;
                    const perpY = cosA;

                    const dynamicLength = Math.min(maxLen, baseRadius * f.lengthRatio) *
                        (0.86 + 0.16 * Math.sin(t * f.waveFreq1 + f.phase2) + pointer.surgeEnergy * 0.15);

                    const startR = baseRadius * 0.88;
                    const startX = centerX + cosA * startR;
                    const startY = centerY + sinA * startR;

                    const sway1 = Math.sin(t * f.waveFreq1 + f.phase1) * dynamicLength * f.amp1;
                    const sway2 = Math.cos(t * f.waveFreq2 + f.phase2) * dynamicLength * f.amp2;
                    const tipSway = Math.sin(t * (f.waveFreq1 * 1.45) + f.phase1 + f.phase2) * dynamicLength * 0.34;

                    const cp1Dist = startR + dynamicLength * 0.34;
                    const cp2Dist = startR + dynamicLength * 0.72;
                    const endDist = startR + dynamicLength;

                    const cp1x = centerX + cosA * cp1Dist + perpX * sway1;
                    const cp1y = centerY + sinA * cp1Dist + perpY * sway1;

                    const cp2x = centerX + cosA * cp2Dist + perpX * sway2;
                    const cp2y = centerY + sinA * cp2Dist + perpY * sway2;

                    const endX = centerX + cosA * endDist + perpX * tipSway;
                    const endY = centerY + sinA * endDist + perpY * tipSway;

                    // Camada 1: Halo externo difuso
                    ctx.beginPath();
                    ctx.moveTo(startX, startY);
                    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, endX, endY);
                    ctx.lineWidth = f.thickness * (2.6 + intensity * 1.8);
                    ctx.strokeStyle = `hsla(${hue.toFixed(1)}, ${sat.toFixed(0)}%, ${light.toFixed(0)}%, ${(intensity * 0.16).toFixed(3)})`;
                    ctx.stroke();

                    // Camada 2: Núcleo do fio
                    ctx.beginPath();
                    ctx.moveTo(startX, startY);
                    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, endX, endY);
                    ctx.lineWidth = f.thickness * (0.75 + intensity * 0.45);
                    ctx.strokeStyle = `hsla(${hue.toFixed(1)}, ${sat.toFixed(0)}%, ${Math.min(72, light + 16).toFixed(0)}%, ${(0.18 + intensity * 0.48).toFixed(3)})`;
                    ctx.stroke();

                    // Pulso energético viajando ao longo do filamento
                    if (f.pulseActive) {
                        f.pulseProgress += dt * f.pulseSpeed * (1 + pointer.surgeEnergy * 0.8);
                        if (f.pulseProgress >= 1) {
                            f.pulseProgress = 0;
                            f.pulseActive = Math.random() > 0.25;
                        } else {
                            const pt = getCubicBezierPoint(
                                f.pulseProgress,
                                startX, startY,
                                cp1x, cp1y,
                                cp2x, cp2y,
                                endX, endY
                            );
                            const pulseFade = Math.sin(f.pulseProgress * Math.PI);
                            const pSize = (5 + f.thickness * 3.5) * (0.6 + pulseFade * 0.7);
                            const sprite = (i % 3 === 0) ? goldSparkSprite : sparkSprite;
                            ctx.globalAlpha = pulseFade * 0.55;
                            ctx.drawImage(sprite, pt.x - pSize * 0.5, pt.y - pSize * 0.5, pSize, pSize);
                            ctx.globalAlpha = 1;                        }
                    } else if (Math.random() < dt * 0.6) {
                        f.pulseActive = true;
                        f.pulseProgress = 0;
                    }

                    // Centelha luminosa na ponta
                    if (intensity > 0.38) {
                        const tipSize = (5 + f.thickness * 4) * intensity;
                        const sprite = (hue > 30 && hue < 65) ? goldSparkSprite : sparkSprite;
                        ctx.globalAlpha = intensity * 0.52;
                        ctx.drawImage(sprite, endX - tipSize * 0.5, endY - tipSize * 0.5, tipSize, tipSize);
                        ctx.globalAlpha = 1;
                    }
                }
            }

            /**             * Desenha poeira estelar bioluminescente ao redor da esfera
             */
            function drawSpores(t, dt) {
                ctx.globalCompositeOperation = 'lighter';
                const maxBound = Math.max(width, height) * 0.62;

                for (let i = 0; i < spores.length; i++) {
                    const s = spores[i];
                    s.angle += s.orbitSpeed * dt;
                    s.dist += s.driftSpeed * dt * (1 + pointer.surgeEnergy * 1.4);

                    if (s.dist > maxBound) {
                        spores[i] = createSpore(false);
                        continue;
                    }

                    const sx = centerX + Math.cos(s.angle) * s.dist;
                    const sy = centerY + Math.sin(s.angle) * s.dist;
                    const twinkle = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.5 + s.phase), 2);
                    const drawSize = s.size * 4.5 * twinkle;

                    ctx.globalAlpha = twinkle * 0.42;
                    ctx.drawImage(
                        s.isGold ? goldSparkSprite : sparkSprite,
                        sx - drawSize * 0.5,
                        sy - drawSize * 0.5,
                        drawSize,
                        drawSize
                    );
                }
                ctx.globalAlpha = 1;
            }

            /**
             * Desenha ondas de choque expansivas ao clicar/tocar na tela
             */
            function drawShockwaves(dt) {
                if (shockwaves.length === 0) return;

                ctx.globalCompositeOperation = 'lighter';
                for (let i = shockwaves.length - 1; i >= 0; i--) {
                    const sw = shockwaves[i];
                    sw.progress += dt * 1.15;

                    if (sw.progress >= 1) {
                        shockwaves.splice(i, 1);
                        continue;
                    }

                    const ease = 1 - Math.pow(1 - sw.progress, 3);
                    const currentR = baseRadius * 0.95 + ease * Math.min(width, height) * 0.48;
                    const alpha = (1 - sw.progress) * 0.34;

                    ctx.beginPath();
                    ctx.arc(centerX, centerY, currentR, 0, Math.PI * 2);
                    ctx.strokeStyle = `rgba(95, 215, 250, ${alpha})`;
                    ctx.lineWidth = 2.4 * (1 - sw.progress);
                    ctx.stroke();

                    ctx.beginPath();
                    ctx.arc(centerX, centerY, currentR * 0.94, 0, Math.PI * 2);
                    ctx.strokeStyle = `rgba(215, 85, 240, ${alpha * 0.65})`;
                    ctx.lineWidth = 1.2 * (1 - sw.progress);
                    ctx.stroke();
                }
            }

            /**
             * Desenha a esfera central, a corona e o Olho Cósmico detalhado
             */
            function drawSphereAndEye(t) {
                const pulse = Math.sin(t * 2.2) * 0.03 + Math.cos(t * 3.7) * 0.015 + pointer.surgeEnergy * 0.08;
                const r = baseRadius * (1 + pulse);
                const innerR = r * 0.93;

                // 1. Aura volumétrica externa suavizada
                const auraDrawSize = r * 5.2;
                ctx.save();
                ctx.translate(centerX, centerY);
                ctx.rotate(t * 0.15);
                ctx.drawImage(auraSprite, -auraDrawSize * 0.5, -auraDrawSize * 0.5, auraDrawSize, auraDrawSize);
                ctx.restore();

                // 2. Anéis orbitais de plasma suavizados
                drawOrbitalRings(t, r);

                // 3. Olho Cósmico Central (brilho intenso preservado + paralaxe 3D + pálpebras anatômicas)
                ctx.save();
                ctx.beginPath();
                ctx.arc(centerX, centerY, innerR, 0, Math.PI * 2);
                ctx.clip();

                // Fundo da esclera cósmica
                ctx.globalCompositeOperation = 'source-over';
                const scleraGrad = ctx.createRadialGradient(centerX, centerY, r * 0.25, centerX, centerY, r * 0.95);
                scleraGrad.addColorStop(0.0, '#020512');
                scleraGrad.addColorStop(0.68, '#081b46');
                scleraGrad.addColorStop(0.90, '#1e78d6');
                scleraGrad.addColorStop(1.0, '#7ce8ff');
                ctx.fillStyle = scleraGrad;
                ctx.fillRect(centerX - r, centerY - r, r * 2, r * 2);

                // Posição da íris e pupila baseada no olhar com paralaxe 3D e encurtamento de perspectiva
                const maxOffset = r * 0.42;
                const irisX = centerX + eye.lookX * maxOffset;
                const irisY = centerY + eye.lookY * maxOffset;
                const irisR = r * 0.64;

                const gazeMag = Math.min(1, Math.hypot(eye.lookX, eye.lookY) / 0.52);
                const gazeAngle = Math.atan2(eye.lookY, eye.lookX);
                const foreshorten = 1 - gazeMag * gazeMag * 0.16;

                // Desenho da íris vibrante com perspectiva esférica
                ctx.save();
                ctx.translate(irisX, irisY);
                ctx.rotate(gazeAngle);
                ctx.scale(foreshorten, 1);
                ctx.rotate(-gazeAngle + Math.sin(t * 0.35) * 0.08);
                ctx.globalCompositeOperation = 'lighter';
                const irisDrawSize = irisR * 2.08;
                ctx.drawImage(irisBaseSprite, -irisDrawSize * 0.5, -irisDrawSize * 0.5, irisDrawSize, irisDrawSize);

                // Desenho dos anéis de energia giratórios dentro da íris
                ctx.rotate(eye.innerRingAngle);
                ctx.drawImage(irisRunesSprite, -irisDrawSize * 0.5, -irisDrawSize * 0.5, irisDrawSize, irisDrawSize);
                ctx.restore();

                // Paralaxe profunda da pupila
                const pupilX = irisX + eye.lookX * (r * 0.045);
                const pupilY = irisY + eye.lookY * (r * 0.045);
                const pupilR = irisR * eye.pupilScale;

                // Anel de plasma intenso ao redor da pupila
                ctx.save();
                ctx.translate(pupilX, pupilY);
                ctx.rotate(gazeAngle);
                ctx.scale(foreshorten, 1);
                ctx.globalCompositeOperation = 'lighter';
                const rimGrad = ctx.createRadialGradient(0, 0, pupilR * 0.85, 0, 0, pupilR * 1.48);
                rimGrad.addColorStop(0.0, 'rgba(255, 225, 115, 0.95)');
                rimGrad.addColorStop(0.45, 'rgba(245, 70, 195, 0.62)');
                rimGrad.addColorStop(1.0, 'rgba(0, 210, 255, 0)');
                ctx.fillStyle = rimGrad;
                ctx.beginPath();
                ctx.arc(0, 0, pupilR * 1.48, 0, Math.PI * 2);
                ctx.fill();

                // Pupila negra absoluta
                ctx.globalCompositeOperation = 'source-over';
                ctx.beginPath();
                ctx.arc(0, 0, pupilR, 0, Math.PI * 2);
                ctx.fillStyle = '#000000';
                ctx.fill();
                ctx.restore();

                // Sombreamento 3D esférico nas bordas do globo ocular
                ctx.globalCompositeOperation = 'source-over';
                const sphereShadow = ctx.createRadialGradient(centerX, centerY, r * 0.50, centerX, centerY, innerR);
                sphereShadow.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
                sphereShadow.addColorStop(0.72, 'rgba(1, 5, 18, 0.45)');
                sphereShadow.addColorStop(1.0, 'rgba(0, 3, 14, 0.88)');
                ctx.fillStyle = sphereShadow;
                ctx.fillRect(centerX - r, centerY - r, r * 2, r * 2);

                // Reflexos especulares nítidos na superfície externa da córnea
                ctx.globalCompositeOperation = 'lighter';
                const catch1X = centerX - r * 0.28 + eye.lookX * maxOffset * 0.24;
                const catch1Y = centerY - r * 0.28 + eye.lookY * maxOffset * 0.24;
                ctx.save();
                ctx.translate(catch1X, catch1Y);
                ctx.rotate(-Math.PI * 0.25);
                ctx.beginPath();
                ctx.ellipse(0, 0, r * 0.17, r * 0.085, 0, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
                ctx.fill();
                ctx.restore();

                const catch2X = centerX + r * 0.27 + eye.lookX * maxOffset * 0.20;
                const catch2Y = centerY + r * 0.25 + eye.lookY * maxOffset * 0.20;
                ctx.beginPath();
                ctx.arc(catch2X, catch2Y, r * 0.055, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(145, 235, 255, 0.68)';
                ctx.fill();

                // 4. Pálpebras Anatômicas Orgânicas (Curvas de Bézier Assimétricas + Sombra Projetada)
                const lidGazeShift = eye.lookY * innerR * 0.18;
                const upperOpenY = centerY - innerR * 0.94 + lidGazeShift;
                const lowerOpenY = centerY + innerR * 0.96 + lidGazeShift * 0.65;
                const meetY = centerY + innerR * 0.44 + lidGazeShift * 0.35;

                const blinkEase = eye.blinkAmount;
                const upperLidCenterY = upperOpenY + (meetY - upperOpenY) * blinkEase;
                const lowerLidCenterY = lowerOpenY + (meetY - lowerOpenY) * blinkEase;

                // Sombra projetada pela pálpebra superior sobre o globo ocular
                ctx.globalCompositeOperation = 'source-over';
                const shadowDepth = innerR * (0.28 + blinkEase * 0.45);
                const lidShadowGrad = ctx.createLinearGradient(0, upperLidCenterY - innerR * 0.15, 0, upperLidCenterY + shadowDepth);
                lidShadowGrad.addColorStop(0.0, `rgba(0, 2, 10, ${0.72 + blinkEase * 0.25})`);
                lidShadowGrad.addColorStop(0.45, `rgba(0, 3, 14, ${0.26 + blinkEase * 0.35})`);                lidShadowGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
                ctx.fillStyle = lidShadowGrad;
                ctx.fillRect(centerX - r, upperLidCenterY - innerR * 0.2, r * 2, shadowDepth + innerR * 0.25);

                const leftCornerX = centerX - innerR * 1.05;
                const rightCornerX = centerX + innerR * 1.05;
                const cornerY = centerY + lidGazeShift * 0.35;

                const upperCtrlY = upperLidCenterY - innerR * 0.36 * (1 - blinkEase * 1.18);
                const lowerCtrlY = lowerLidCenterY + innerR * 0.32 * (1 - blinkEase * 1.12);

                // Pálpebra Superior
                ctx.beginPath();
                ctx.moveTo(leftCornerX, centerY - r * 1.2);
                ctx.lineTo(rightCornerX, centerY - r * 1.2);
                ctx.lineTo(rightCornerX, cornerY);
                ctx.quadraticCurveTo(centerX, upperCtrlY, leftCornerX, cornerY);
                ctx.closePath();

                const upperLidFill = ctx.createLinearGradient(0, centerY - innerR, 0, upperLidCenterY + 6);
                upperLidFill.addColorStop(0.0, '#010206');
                upperLidFill.addColorStop(0.82, '#030816');
                upperLidFill.addColorStop(1.0, '#081736');
                ctx.fillStyle = upperLidFill;
                ctx.fill();

                // Pálpebra Inferior
                ctx.beginPath();
                ctx.moveTo(leftCornerX, centerY + r * 1.2);
                ctx.lineTo(rightCornerX, centerY + r * 1.2);
                ctx.lineTo(rightCornerX, cornerY);
                ctx.quadraticCurveTo(centerX, lowerCtrlY, leftCornerX, cornerY);
                ctx.closePath();

                const lowerLidFill = ctx.createLinearGradient(0, lowerLidCenterY - 6, 0, centerY + innerR);
                lowerLidFill.addColorStop(0.0, '#06122b');
                lowerLidFill.addColorStop(0.25, '#020612');
                lowerLidFill.addColorStop(1.0, '#010206');
                ctx.fillStyle = lowerLidFill;
                ctx.fill();

                // Filete luminoso sutil na borda ciliar das pálpebras
                ctx.globalCompositeOperation = 'lighter';
                const rimAlpha = 0.28 + blinkEase * 0.52;

                ctx.beginPath();
                ctx.moveTo(leftCornerX, cornerY);
                ctx.quadraticCurveTo(centerX, upperCtrlY, rightCornerX, cornerY);
                ctx.lineWidth = 1.6;
                ctx.strokeStyle = `rgba(110, 225, 255, ${rimAlpha})`;
                ctx.stroke();

                ctx.beginPath();
                ctx.moveTo(leftCornerX, cornerY);
                ctx.quadraticCurveTo(centerX, lowerCtrlY, rightCornerX, cornerY);
                ctx.lineWidth = 1.2;
                ctx.strokeStyle = `rgba(155, 130, 255, ${rimAlpha * 0.75})`;
                ctx.stroke();

                ctx.restore();

                // 5. Anel limbal externo brilhante com dispersão cromática
                ctx.globalCompositeOperation = 'lighter';
                ctx.beginPath();
                ctx.arc(centerX, centerY, r * 0.94, 0, Math.PI * 2);
                ctx.lineWidth = 2.0;
                ctx.strokeStyle = 'rgba(120, 235, 255, 0.72)';
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(centerX, centerY, r * 0.965, 0, Math.PI * 2);
                ctx.lineWidth = 1.2;
                ctx.strokeStyle = 'rgba(225, 85, 255, 0.45)';
                ctx.stroke();
            }

            let voiceListening=false,voiceBusy=false,recognition=null,currentAudio=null,voiceAbortController=null,lastTouchTime=0,voiceRunId=0,voiceAudioContext=null;
            let voiceConversationMode='isaac';
            window.isaacVoiceConversationMode='isaac';
            let companionActive=false,companionTimer=null,companionKeepBusyTimer=null,companionQuestion='',companionHistory=[],companionRequestInFlight=false;
            function stopVoiceCompanion(){
                companionActive=false;
                if(companionTimer){clearTimeout(companionTimer);companionTimer=null}
                if(companionKeepBusyTimer){clearInterval(companionKeepBusyTimer);companionKeepBusyTimer=null}
                companionQuestion='';
                companionHistory=[];
                if(window.isaacMonitorAdd)window.isaacMonitorAdd('COMPANHEIRA','IA companheira de voz encerrada.');
            }
            async function requestVoiceCompanion(userReply=''){
                if(companionRequestInFlight)return;
                if(!companionActive||!companionQuestion)return;
                companionRequestInFlight=true;
                try{
                    const response=await fetch('/api/companion',{
                        method:'POST',
                        headers:{'Content-Type':'application/json'},
                        credentials:'same-origin',
                        body:JSON.stringify({
                            question:companionQuestion,
                            userReply:String(userReply||''),
                            history:companionHistory.slice(-6)
                        })
                    });
                    if(!response.ok){
                        let detail='';
                        try{
                            const errData=await response.json();
                            detail=String(errData?.error||errData?.message||'HTTP '+response.status);
                        }catch(_){detail='HTTP '+response.status}
                        if(window.isaacMonitorAdd)window.isaacMonitorAdd('ERRO CLOUDFARE','Cloudflare não respondeu: '+detail);
                        return;
                    }
                    const data=await response.json();
                    const text=cleanVoiceText(data?.answer||'');
                    if(!text){
                        if(window.isaacMonitorAdd)window.isaacMonitorAdd('ERRO CLOUDFARE','Cloudflare retornou resposta vazia.');
                        return;
                    }
                    if(!companionActive)return;
                    companionHistory.push(text);
                    if(companionHistory.length>6)companionHistory=companionHistory.slice(-6);
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('CLOUDFARE','CLOUDFARE 1 RESPONDEU: '+text);
                    appendVoiceChatMessage('assistant',text);
                    speakVoice(text);
                    // A resposta da Cloudflare não deve travar o próximo ciclo de voz.
                    // voiceBusy é controlado pelo ciclo atual de reconhecimento/processamento.
                }catch(err){
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('ERRO CLOUDFARE','Cloudflare não respondeu: '+(err?.message||'falha na comunicação'));
                }finally{
                    companionRequestInFlight=false;
                }
            }
            function scheduleVoiceCompanion(delay=0){
                if(!companionActive)return;
                if(companionTimer)clearTimeout(companionTimer);
                companionTimer=setTimeout(async()=>{
                    companionTimer=null;
                    if(!companionActive)return;
                    await requestVoiceCompanion(companionQuestion);
                },Math.max(0,Number(delay)||0));
            }
            function startVoiceCompanion(question){
                stopVoiceCompanion();
                companionActive=true;
                companionQuestion=String(question||'').trim();
                companionHistory=[];
                if(!companionQuestion)return;
                if(window.isaacMonitorAdd)window.isaacMonitorAdd('CLOUDFARE','CLOUDFARE 1 ATIVO: Cloudflare é a única IA que fala. Isaac responde somente no chat, sem voz.');
                scheduleVoiceCompanion(0);
            }

            // Captura de microfone otimizada para voz: redução de ruído, eco, ganho automático e gate adaptativo.
            let micStream=null,micAudioContext=null,micAnalyser=null,micSource=null,micNoiseFloor=0.012,micRaf=0,micSpeechDetected=false,micLastSpeechAt=0;
            const MIC_SETTINGS={noiseSuppression:true,echoCancellation:true,autoGainControl:true,channelCount:1};
            async function prepareMicrophone(){
                if(!navigator.mediaDevices?.getUserMedia)return false;
                try{
                    if(micStream)return true;
                    micStream=await navigator.mediaDevices.getUserMedia({audio:MIC_SETTINGS,video:false});
                    micAudioContext=new (window.AudioContext||window.webkitAudioContext)();
                    if(micAudioContext.state==='suspended')await micAudioContext.resume();
                    micSource=micAudioContext.createMediaStreamSource(micStream);
                    micAnalyser=micAudioContext.createAnalyser();
                    micAnalyser.fftSize=1024;
                    micAnalyser.smoothingTimeConstant=0.72;
                    micSource.connect(micAnalyser);
                    return true;
                }catch(err){
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('MICROFONE','Processamento avançado indisponível: '+(err?.message||'permissão não concedida'));
                    return false;
                }
            }
            function stopMicrophoneMonitor(){
                if(micRaf){cancelAnimationFrame(micRaf);micRaf=0}
                if(micStream){micStream.getTracks().forEach(t=>t.stop());micStream=null}
                if(micAudioContext){try{micAudioContext.close()}catch(_){}micAudioContext=null}
                micAnalyser=null;micSource=null;micSpeechDetected=false;
            }
            function monitorMicrophone(){
                if(!micAnalyser||!voiceListening)return;
                const data=new Uint8Array(micAnalyser.fftSize);
                micAnalyser.getByteTimeDomainData(data);
                let sum=0;
                for(let i=0;i<data.length;i++){const v=(data[i]-128)/128;sum+=v*v}
                const rms=Math.sqrt(sum/data.length);
                // Estima o ruído de fundo continuamente e exige sinal claramente acima dele.
                micNoiseFloor=micNoiseFloor*0.96+Math.min(rms,0.08)*0.04;
                const threshold=Math.max(0.018,micNoiseFloor*2.15);
                if(rms>threshold){
                    micSpeechDetected=true;
                    micLastSpeechAt=performance.now();
                }
                // Se só houver ruído por tempo prolongado, encerra a captura em vez de mandar lixo para a IA.
                if(!micSpeechDetected && performance.now()-micLastSpeechAt>5500){
                    try{recognition?.stop()}catch(_){}
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('MICROFONE','Nenhuma fala detectada; ruído/áudio insuficiente descartado.');
                    return;
                }
                micRaf=requestAnimationFrame(monitorMicrophone);
            }
            let voiceSessionId=localStorage.getItem('isaac-session-id')||crypto.randomUUID();
            localStorage.setItem('isaac-session-id',voiceSessionId);
            function cleanVoiceText(text){
                let t=String(text||'').replace(/[*_#]/g,'').replaceAll('`','').replace(/\s+/g,' ').trim();
                // O reconhecimento às vezes escreve a pontuação ditada por extenso.
                t=t.replace(/\s+(ponto de interrogação|ponto de exclamação|ponto final|interrogação)\s*[.?!]*$/i,(m,w)=>/interroga/i.test(w)?'?':(/exclama/i.test(w)?'!':'.')).trim();
                // Só barulho/hesitação não é pergunta.
                if(/^(hum+|hm+|mm+|é+|ãh?|uh+|ah+|eh+|hã)$/i.test(t))return '';
                return t;
            }
            function speakVoice(text){
 if(window.isaacWritingModeActive)return;
 const phrase=cleanVoiceText(text);
 if(!phrase)return;
 const run=++voiceRunId;
 if(currentAudio){try{currentAudio.pause();currentAudio.currentTime=0}catch(_){ }currentAudio=null}
 if('speechSynthesis'in window)speechSynthesis.cancel();
 voiceBusy=true;
 const a=document.getElementById('isaacActivity');

 const chunks=[];let rest=phrase;
 while(rest.length>3400){
   let cut=Math.max(rest.lastIndexOf('. ',3400),rest.lastIndexOf('! ',3400),rest.lastIndexOf('? ',3400),rest.lastIndexOf('; ',3400));
   if(cut<1200)cut=rest.lastIndexOf(' ',3400);
   if(cut<1)cut=3400;
   chunks.push(rest.slice(0,cut+1).trim());rest=rest.slice(cut+1).trim();
 }
 if(rest)chunks.push(rest);

 let index=0;
 let audioContext=voiceAudioContext;
 try{
   if(!audioContext){
     const AC=window.AudioContext||window.webkitAudioContext;
     if(AC)audioContext=voiceAudioContext=new AC();
   }
   if(audioContext&&audioContext.state==='suspended')audioContext.resume().catch(()=>{});
 }catch(_){audioContext=null}

 const browserFallback=(message)=>{
   if(run!==voiceRunId)return;
   if(window.isaacMonitorAdd)window.isaacMonitorAdd('TTS','ElevenLabs não reproduziu: '+message+' | usando voz do navegador.');
   if(audioContext){try{const c=audioContext;if(voiceAudioContext===c)voiceAudioContext=null;if(c.state!=='closed')c.close().catch(()=>{})}catch(_){ }}
   if(currentAudio){try{currentAudio.pause();currentAudio.currentTime=0}catch(_){ }currentAudio=null}
   if(!('speechSynthesis'in window)){
     voiceBusy=false;if(a)a.textContent='ERRO NA VOZ';return;
   }
   try{
     speechSynthesis.cancel();
     const u=new SpeechSynthesisUtterance(phrase);
     u.lang='pt-BR';
     u.rate=1;
     u.pitch=1;
     u.volume=1;
     u.onstart=()=>{if(run===voiceRunId&&a)a.textContent='FALANDO'};
     u.onend=()=>{if(run===voiceRunId){voiceBusy=false;if(a)a.textContent='PRONTO'}};
     u.onerror=()=>{if(run===voiceRunId){voiceBusy=false;if(a)a.textContent='ERRO NA VOZ'}};
     speechSynthesis.speak(u);
   }catch(_){
     voiceBusy=false;if(a)a.textContent='ERRO NA VOZ';
   }
 };
 const fail=(message)=>{
   if(run!==voiceRunId)return;
   browserFallback(message||'falha desconhecida');
 };
 const playNext=()=>{
   if(run!==voiceRunId||!voiceBusy)return;
   if(index>=chunks.length){
     voiceBusy=false;
     if(audioContext){try{const c=audioContext;if(voiceAudioContext===c)voiceAudioContext=null;if(c.state!=='closed')c.close().catch(()=>{})}catch(_){ }}
     if(a)a.textContent='PRONTO';
     return;
   }
   const part=chunks[index++];
   fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:part})})
   .then(async r=>{
     if(!r.ok){
       let e={};try{e=await r.json()}catch(_){}
       throw Error(e.details||('ElevenLabs indisponível (HTTP '+r.status+').'));
     }
     return r.arrayBuffer();
   })
   .then(async buffer=>{
     if(run!==voiceRunId||!voiceBusy)return;
     if(audioContext){
       try{
         if(audioContext.state==='suspended')await audioContext.resume();
         const decoded=await audioContext.decodeAudioData(buffer.slice(0));
         if(run!==voiceRunId||!voiceBusy)return;
         await new Promise((resolve,reject)=>{
           const source=audioContext.createBufferSource();
           source.buffer=decoded;
           const gain=audioContext.createGain();
           gain.gain.value=1;
           source.connect(gain).connect(audioContext.destination);
           currentAudio={pause:()=>{try{source.stop()}catch(_){ }},currentTime:0};
           source.onended=()=>{
             if(run!==voiceRunId){resolve();return}
             if(currentAudio&&currentAudio.pause)currentAudio=null;
             resolve();playNext();
           };
           if(a)a.textContent='FALANDO';
           try{source.start(0)}catch(e){reject(e)}
         });
         return;
       }catch(e){
         console.warn('WebAudio TTS falhou, tentando áudio HTML:',e);
       }
     }
     const blob=new Blob([buffer],{type:'audio/mpeg'});
     const url=URL.createObjectURL(blob),audio=new Audio();
     audio.preload='auto';audio.src=url;audio.setAttribute('playsinline','');currentAudio=audio;
     await new Promise((resolve,reject)=>{
       audio.onended=()=>{URL.revokeObjectURL(url);if(currentAudio===audio)currentAudio=null;resolve();if(run===voiceRunId&&voiceBusy)playNext()};
       audio.onerror=()=>{URL.revokeObjectURL(url);if(currentAudio===audio)currentAudio=null;reject(Error('Falha ao reproduzir o áudio do ElevenLabs.'))};
       if(a)a.textContent='FALANDO';
       audio.play().catch(reject);
     });
   })
   .catch(err=>fail(err?.message||'Falha no ElevenLabs.'));
 };
 playNext();
}
            window.isaacSpeakVoice=speakVoice;
            function stopVoice(){stopVoiceCompanion();voiceRunId++;voiceListening=false;stopMicrophoneMonitor();closeIsaacCameraQuestion(true);if(recognition){const r=recognition;recognition=null;r.onresult=null;r.onerror=null;r.onend=null;try{r.abort()}catch(_){try{r.stop()}catch(__){}}}if(voiceAbortController){try{voiceAbortController.abort()}catch(_){ }voiceAbortController=null}if(currentAudio){try{currentAudio.pause();currentAudio.currentTime=0}catch(_){ }currentAudio=null}if('speechSynthesis'in window)speechSynthesis.cancel();voiceBusy=false;const a=document.getElementById('isaacActivity');if(a)a.textContent='PRONTO'}
            window.isaacStopVoice=stopVoice;
            window.isaacStartVoice=startVoice;

            // Compatibilidade com o fluxo de voz. O módulo atual da câmera é carregado abaixo.
            // Nenhum elemento de vídeo é criado ou exibido na interface.
            function closeIsaacCameraQuestion(discard=false){
                const modal=document.getElementById('isaacCameraQuestion');
                if(modal){modal.classList.remove('open');modal.setAttribute('aria-hidden','true');}
                if(false){
                    try{window.stopIsaacCameraRecording();}catch(_){ }
                }
            }

            async function startVoice(){
                voiceConversationMode=window.isaacVoiceConversationMode||voiceConversationMode||'isaac';
                if(window.isaacMonitorAdd)window.isaacMonitorAdd('VOZ','Iniciando voz no modo: '+(voiceConversationMode==='cloudflare'?'CLOUDFARE 1':'ISAAC 1'));
                if(window.isaacWritingModeActive)return;
                const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
                if(!SR){speakVoice('O reconhecimento de voz não está disponível neste navegador.');return}
                if(voiceBusy||voiceListening){stopVoice();return}
                if('speechSynthesis'in window)speechSynthesis.cancel();
                if(currentAudio){try{currentAudio.pause();currentAudio.currentTime=0}catch(_){ }currentAudio=null}
                // A esfera central continua exclusiva para ouvir.
                // A câmera possui fluxo separado e não interfere no reconhecimento de voz.
                const activity=document.getElementById('isaacActivity');
                if(activity)activity.textContent='OUVINDO';
                voiceListening=true;
                try{if(navigator.vibrate)navigator.vibrate(25)}catch(_){ } // um toquinho avisa que já está ouvindo
                triggerSurge();
                // Não abra getUserMedia ao mesmo tempo que SpeechRecognition.
                // No Android isso pode fazer o reconhecimento encerrar sem entregar onresult.
                heardText='';clearTimeout(silenceTimer);
                recognition=new SR;
                recognition.lang='pt-BR';
                recognition.continuous=false;
                recognition.interimResults=true; // mostra no balão o que está ouvindo, enquanto a pessoa fala
                recognition.maxAlternatives=1;
                let finalReceived=false;
                recognition.onresult=async event=>{
                    if(finalReceived)return;
                    const question=cleanVoiceText(Array.from(event.results||[]).map(r=>r?.[0]?.transcript||'').join(' '));
                    if(!question)return;
                    if(!Array.from(event.results||[]).some(r=>r&&r.isFinal)){
                        try{document.dispatchEvent(new CustomEvent('isaac-voice-activity',{detail:{on:true,kick:Math.abs(question.length-heardText.length)}}))}catch(_){ }
                        heardText=question;
                        try{document.dispatchEvent(new CustomEvent('isaac-voice-text',{detail:question}))}catch(_){ }
                        // Parou de falar por um instante: encerra a escuta e manda o que ouviu (o navegador às vezes fica esperando).
                        clearTimeout(silenceTimer);
                        const rec=recognition;
                        const nWords=question.split(/\s+/).length;
                        const unfinished=/\b(e|que|de|do|da|dos|das|o|a|os|as|um|uma|para|pra|com|mais|menos|em|no|na|por|ou|se|como|qual|quem|quanto|quando|onde)$/i.test(question);
                        const wait=unfinished?2600:(nWords<=2?2200:1700); // frase incompleta ou muito curta: espera mais um pouco
                        silenceTimer=setTimeout(()=>{try{rec&&rec.stop()}catch(_){ }},wait);
                        return;
                    }
                    clearTimeout(silenceTimer);heardText='';
                    // Filtro de ruído: descarta o que o reconhecimento "entendeu" de barulho de fundo.
                    // 1) confiança muito baixa do próprio reconhecimento; 2) o microfone quase não captou voz (quando o medidor está ligado).
                    {
                        const conf=Math.max(0,...Array.from(event.results||[]).map(r=>Number(r&&r[0]&&r[0].confidence)||0));
                        const peak=window.IsaacVoiceMeter&&window.IsaacVoiceMeter.live()?window.IsaacVoiceMeter.peak():null;
                        if((conf>0&&conf<0.3)||(peak!==null&&peak<0.08)){
                            if(window.isaacMonitorAdd)window.isaacMonitorAdd('RUIDO','Descartado como ruído de fundo (confiança '+conf.toFixed(2)+(peak!==null?', pico '+peak.toFixed(2):'')+'): '+question);
                            heardText='';
                            const a2=document.getElementById('isaacActivity');if(a2)a2.textContent='NÃO ENTENDI';
                            return;
                        }
                    }
                    finalReceived=true;
                    voiceListening=false;
                    if(activity)activity.textContent='PENSANDO';
                    if(inlineMode){handleInlineQuestion(question);return}
                    voiceConversationMode=window.isaacVoiceConversationMode||voiceConversationMode||'isaac';
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('PERGUNTA',question);
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('VOZ','Pergunta encaminhada para: '+(voiceConversationMode==='cloudflare'?'CLOUDFARE 1':'ISAAC 1'));
                    voiceBusy=true;
                    // O modo escolhido dentro de LOGS define quem responde por voz.
                    // ISAAC: pergunta e resposta passam pelo núcleo do Isaac e Isaac fala.
                    // CLOUDFARE: a pergunta continua indo ao Isaac para o chat normal,
                    // mas somente a companheira Cloudflare responde por voz.
                    if(voiceConversationMode==='cloudflare'){
                        if(companionActive){
                            companionQuestion=companionQuestion||question;
                            requestVoiceCompanion(question);
                        }else{
                            startVoiceCompanion(question);
                        }
                    }else{
                        stopVoiceCompanion();
                    }
                    try{
                        voiceAbortController=new AbortController();
                        const voiceTimeout=setTimeout(()=>{try{voiceAbortController?.abort()}catch(_){}},180000);
                        const data=await requestIsaacJson(question,voiceAbortController.signal,currentVoiceSession(),status=>{const a=document.getElementById('isaacActivity');if(a)a.textContent=Isaac.activityLabel(status)});
                        if(window.isaacMonitorAdd){
                            window.isaacMonitorAdd('RESPOSTA',data.answer||'');
                            if(data.queries?.length)window.isaacMonitorAdd('PESQUISA','Consultas: '+data.queries.join(' | '));
                            if(data.sources?.length)window.isaacMonitorAdd('FONTES','Fontes encontradas:',data.sources);
                        }
                        clearTimeout(voiceTimeout);
                        voiceAbortController=null;
                        appendVoiceChatMessage('user',question);
                        // CLOUDFARE: Isaac só processa em segundo plano. A resposta
                        // que chega ao usuário é exclusivamente da Cloudflare.
                        if(voiceConversationMode==='isaac'){
                            appendVoiceChatMessage('assistant',data.answer||'Não consegui gerar uma resposta.',{sources:Isaac.cleanSources(data.sources)});
                            speakVoice(data.answer||'Não consegui gerar uma resposta.');
                        }else if(window.isaacMonitorAdd){
                            window.isaacMonitorAdd('ISAAC','Isaac processou em segundo plano; resposta ao usuário exclusiva com CLOUDFARE.');
                        }
                        // speakVoice() controla o ciclo de áudio e mantém FALANDO até o fim da reprodução.
                        // Não marque PRONTO aqui, pois isso cancelava a condição de reprodução do áudio.
                        if(window.isaacMonitorAdd)window.isaacMonitorAdd('VOZ','Resposta encaminhada para reprodução de voz.');
                    }catch(err){
                        try{clearTimeout(voiceTimeout)}catch(_){}
                        voiceAbortController=null;
                        if(err?.name==='AbortError')return;
                        voiceBusy=false;
                        appendVoiceChatMessage('assistant','Não consegui concluir a resposta no chat.');
                        if(activity)activity.textContent='PRONTO';
                        if(window.isaacMonitorAdd)window.isaacMonitorAdd('ERRO',err?.message||'Não consegui processar sua solicitação.');
                    }
                };
                // Atividade da voz (para a bolinha pulsar com a fala sem abrir um segundo microfone, o que derruba a escuta no Android)
                const act=(on)=>{try{document.dispatchEvent(new CustomEvent('isaac-voice-activity',{detail:{on}}))}catch(_){ }};
                recognition.onspeechstart=()=>act(true);
                recognition.onspeechend=()=>act(false);
                recognition.onsoundend=()=>act(false);
                recognition.onerror=event=>{
                    voiceListening=false;
                    stopMicrophoneMonitor();
                    const code=event?.error||'erro_desconhecido';
                    lastVoiceError=code;
                    try{document.dispatchEvent(new CustomEvent('isaac-voice-error',{detail:code}))}catch(_){ }
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('RECONHECIMENTO','SpeechRecognition: '+code);
                    if(!finalReceived&&!voiceBusy){
                        if(activity)activity.textContent=code==='no-speech'?'NÃO ENTENDI':'ERRO NA ESCUTA';
                    }
                };
                recognition.onend=()=>{
                    clearTimeout(silenceTimer);
                    if(!finalReceived&&!voiceBusy&&heardText&&recognition){
                        // A escuta acabou sem entregar o texto final: usa o que já tinha sido ouvido.
                        const t=heardText;heardText='';
                        recognition.onresult({results:[Object.assign([{transcript:t}],{isFinal:true})]});
                        return;
                    }
                    voiceListening=false;
                    stopMicrophoneMonitor();
                    // Se houve transcrição, o fluxo de PENSANDO/resposta já está em andamento.
                    // Nunca voltar silenciosamente para PRONTO antes de enviar a pergunta.
                    if(!finalReceived&&!voiceBusy){
                        if(activity)activity.textContent='PRONTO';
                        if(window.isaacMonitorAdd)window.isaacMonitorAdd('RECONHECIMENTO','A captura terminou sem entregar uma transcrição.');
                    }
                };
                try{
                    recognition.start();
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('RECONHECIMENTO','Escuta iniciada em pt-BR.');
                }catch(err){
                    voiceListening=false;
                    stopMicrophoneMonitor();
                    if(activity)activity.textContent='ERRO NA ESCUTA';
                    if(window.isaacMonitorAdd)window.isaacMonitorAdd('ERRO',err?.message||'Não foi possível iniciar o reconhecimento.');
                }
            }
            function appendVoiceChatMessage(role,text,meta){
                const clean=String(text||'').trim();
                if(!clean)return;
                // Legenda na tela de voz (útil se o áudio falhar ou o som estiver baixo).
                const cap=document.getElementById(role==='user'?'voiceCaptionUser':'voiceCaptionIsaac');
                if(cap){
                    cap.textContent=(role==='user'?'Você: ':'')+clean.slice(0,700);
                    if(role==='user'){const other=document.getElementById('voiceCaptionIsaac');if(other)other.textContent=''}
                }
                // E a conversa fica salva no histórico do chat.
                if(window.IsaacApp&&window.IsaacApp.voiceMessage)window.IsaacApp.voiceMessage(role,clean,meta||{});
            }
            // Cada conversa do chat tem a própria sessão no servidor; a voz usa a conversa aberta.
            function currentVoiceSession(){
                return (window.IsaacApp&&window.IsaacApp.sessionId&&window.IsaacApp.sessionId())||voiceSessionId;
            }
            async function requestIsaacJson(question, signal, sessionId, onStatus){
                return Isaac.request(question,{signal,sessionId,onStatus});
            }
            window.requestIsaacJson = requestIsaacJson;

            function isCenterVoiceTap(x,y){return Math.hypot(x-centerX,y-centerY)<=baseRadius*1.18}
            function drawVoiceState(){if(!voiceListening&&!voiceBusy)return;ctx.save();ctx.globalCompositeOperation='lighter';const rr=baseRadius*(voiceListening?1.13:1.06);const alpha=voiceListening?0.55+Math.sin(time*7)*0.16:0.28+Math.sin(time*5)*0.08;ctx.beginPath();ctx.arc(centerX,centerY,rr,0,Math.PI*2);ctx.strokeStyle=voiceListening?'rgba(80,220,255,'+alpha+')':'rgba(175,90,255,'+alpha+')';ctx.lineWidth=voiceListening?2.8:2;ctx.stroke();ctx.restore()}

            /**
             * Eventos de interação (rastreamento suave e surto de energia ao clicar/tocar)
             */
            function triggerSurge() {
                pointer.surgeEnergy = 1.0;
                shockwaves.push({ progress: 0 });
            }


            function handlePointerMove(clientX, clientY) {
                pointer.x = clientX;
                pointer.y = clientY;
                pointer.active = true;

                clearTimeout(pointer.timeout);
                pointer.timeout = setTimeout(() => {
                    pointer.active = false;
                }, 2600);
            }

            window.addEventListener('mousemove', (e) => {
                if (!overlayOpen) return;
                handlePointerMove(e.clientX, e.clientY);
            }, { passive: true });

            window.addEventListener('mousedown', (e) => {
                if (!overlayOpen) return;
                handlePointerMove(e.clientX, e.clientY);
                triggerSurge();
                if (isCenterVoiceTap(e.clientX, e.clientY)) startVoice();
            }, { passive: true });

            window.addEventListener('touchstart', (e) => {
                if (overlayOpen && e.touches.length > 0) {
                    const x=e.touches[0].clientX, y=e.touches[0].clientY;
                    handlePointerMove(x,y);
                    triggerSurge();
                    if (isCenterVoiceTap(x,y)) {
                        e.preventDefault();
                        startVoice();
                    }
                }
            }, { passive: false });

            window.addEventListener('touchmove', (e) => {
                if (overlayOpen && e.touches.length > 0) {
                    handlePointerMove(e.touches[0].clientX, e.touches[0].clientY);
                }
            }, { passive: true });

            /**
             * Loop principal de renderização
             */
            function render(timestamp) {
                if (!lastTimestamp) lastTimestamp = timestamp;
                const dt = Math.min((timestamp - lastTimestamp) * 0.001, 0.05);
                lastTimestamp = timestamp;
                time += dt;

                pointer.surgeEnergy *= Math.exp(-3.2 * dt);

                ctx.globalCompositeOperation = 'source-over';
                ctx.fillStyle = '#000000';
                ctx.fillRect(0, 0, width, height);

                updateEye(time, dt);
                drawSpores(time, dt);
                drawShockwaves(dt);
                drawFilaments(time, dt);
                drawSphereAndEye(time);
                drawVoiceState();

                rafId = requestAnimationFrame(render);
            }

            window.addEventListener('resize', () => { if (overlayOpen) resize(); }, { passive: true });

            /* ===== Tela de conversa por voz (abre sobre o chat) =====
               A esfera só anima enquanto a tela está aberta, para poupar bateria no celular. */
            const voiceOverlay = document.getElementById('voiceOverlay');
            let overlayOpen = false, rafId = 0, sphereReady = false;
            window.isaacWritingModeActive = true; // tela de voz fechada: o Isaac não fala em voz alta

            function startSphere() {
                if (!sphereReady) { createSprites(); resize(); initEntities(); sphereReady = true; }
                else resize();
                lastTimestamp = 0;
                if (!rafId) rafId = requestAnimationFrame(render);
            }
            function stopSphere() {
                if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
            }
            function openVoice(opts) {
                if (!voiceOverlay || overlayOpen) return;
                overlayOpen = true;
                window.isaacWritingModeActive = false;
                voiceOverlay.classList.add('open');
                voiceOverlay.setAttribute('aria-hidden', 'false');
                if (window.lucide) lucide.createIcons(voiceOverlay);
                startSphere();
                const hint = document.getElementById('voiceHint');
                const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
                if (hint) hint.textContent = SR ? 'Toque na esfera para falar' : 'Este navegador não tem reconhecimento de voz';
                // Abrir pelo botão já começa a ouvir (o toque no botão conta como gesto do usuário).
                if (opts && opts.listen && SR) startVoice();
            }
            function closeVoice() {
                if (!overlayOpen) return;
                stopVoice();
                overlayOpen = false;
                window.isaacWritingModeActive = true;
                stopSphere();
                voiceOverlay.classList.remove('open');
                voiceOverlay.setAttribute('aria-hidden', 'true');
                if (window.IsaacApp && window.IsaacApp.refresh) window.IsaacApp.refresh();
            }
            // ---- Modo de voz dentro do chat: não abre a esfera, a tela continua a mesma ----
            let inlineMode = false;
            let heardText = '', silenceTimer = 0; // o que já foi ouvido nesta escuta, e o relógio do silêncio
            const setActivity = t => { const a = document.getElementById('isaacActivity'); if (a) a.textContent = t; };
            // Conversa contínua: depois de cada resposta volta a ouvir sozinho, até a pessoa tocar de novo no botão
            // ou até 3 escutas seguidas sem ninguém falar. A tela fica acesa enquanto a conversa dura.
            let lastVoiceError = '', errRetries = 0, emptyStreak = 0, hadQuestion = false, restartTimer = 0, wakeLock = null;
            async function holdScreen() { try { if (navigator.wakeLock && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (_) { wakeLock = null; } }
            function releaseScreen() { try { if (wakeLock) wakeLock.release(); } catch (_) {} wakeLock = null; }
            document.addEventListener('visibilitychange', () => { if (!document.hidden && inlineMode) holdScreen(); });
            function continueListening() {
                clearTimeout(restartTimer);
                restartTimer = setTimeout(() => {
                    if (!inlineMode || voiceBusy || voiceListening) return;
                    hadQuestion = false;
                    if (window.IsaacApp) IsaacApp.voiceState('listening');
                    startVoice();
                }, 900);
            }
            function endInline() {
                clearTimeout(restartTimer);
                releaseScreen();
                inlineMode = false;
                if (!overlayOpen) window.isaacWritingModeActive = true; // volta a não falar em voz alta
                if (window.IsaacApp) IsaacApp.voiceState('idle');
            }
            async function handleInlineQuestion(question) {
                emptyStreak = 0; hadQuestion = true;
                voiceBusy = true;
                if (window.IsaacApp) IsaacApp.voiceState('thinking');
                let answer = null;
                try { answer = await IsaacApp.askByVoice(question); } catch (_) { answer = null; }
                if (!inlineMode) return; // a pessoa cancelou enquanto o Isaac pensava
                if (answer) { if (window.IsaacApp) IsaacApp.voiceState('thinking', 'Preparando a voz…'); speakVoice(answer); }
                else { voiceBusy = false; setActivity('PRONTO'); }
            }
            function toggleInline() {
                if (overlayOpen || !window.IsaacApp) return;
                if (inlineMode && voiceListening && heardText) { // tocou enquanto ouvia e já havia fala: encerra a escuta e ENVIA
                    clearTimeout(silenceTimer);
                    try { recognition && recognition.stop(); } catch (_) {}
                    return;
                }
                if (inlineMode) { // segundo toque: para de ouvir, de pensar ou de falar
                    if (voiceBusy && !voiceListening && window.IsaacApp.abort) IsaacApp.abort();
                    inlineMode = false;
                    clearTimeout(restartTimer);
                    stopVoice();
                    endInline();
                    return;
                }
                if (!window.IsaacVoice.supported()) { IsaacApp.toast('O reconhecimento de voz não está disponível neste navegador.'); return; }
                inlineMode = true;
                emptyStreak = 0; hadQuestion = false; errRetries = 0; lastVoiceError = '';
                holdScreen();
                window.isaacWritingModeActive = false; // libera a fala enquanto a conversa por voz está ativa
                IsaacApp.voiceState('listening');
                startVoice();
            }
            // O motor de voz escreve o estado em #isaacActivity; o botão e a faixa do chat acompanham.
            (function watchActivity() {
                const a = document.getElementById('isaacActivity');
                if (!a || !window.MutationObserver) return;
                const FALHAS = { 'NÃO ENTENDI': 'Não ouvi nada. Toque no microfone e fale de novo.', 'ERRO NA ESCUTA': 'Não consegui usar o microfone. Confira a permissão do navegador.', 'ERRO NA VOZ': 'Não consegui falar a resposta em voz alta.' };
                new MutationObserver(records => {
                    // Cada escrita em #isaacActivity vira um nó de texto novo; lê todas, na ordem.
                    const valores = [];
                    for (const r of records) { if (r.addedNodes.length) r.addedNodes.forEach(n => valores.push((n.textContent || '').trim())); else valores.push((a.textContent || '').trim()); }
                    for (const t of valores) {
                        if (!inlineMode || !window.IsaacApp) return;
                        if (t === 'OUVINDO') IsaacApp.voiceState('listening');
                        else if (t === 'FALANDO') IsaacApp.voiceState('speaking');
                        else if (t === 'NÃO ENTENDI') { /* quem decide é o PRONTO que vem logo depois */ }
                        else if (t === 'PRONTO') {
                            if (voiceBusy || voiceListening) continue;
                            if (!hadQuestion) emptyStreak++;
                            if (emptyStreak >= 3) { IsaacApp.toast('Não ouvi nada. Toque no microfone para falar de novo.'); endInline(); }
                            else continueListening();
                        }
                        else if (t === 'ERRO NA ESCUTA' && inlineMode && errRetries < 1 && ['aborted', 'audio-capture'].includes(lastVoiceError)) { errRetries++; continueListening(); } // falha passageira: tenta de novo uma vez
                        else if (FALHAS[t]) {
                            const why = { 'not-allowed': ' O navegador bloqueou o microfone: toque no cadeado ao lado do endereço e permita.', 'service-not-allowed': ' O navegador bloqueou o microfone: toque no cadeado ao lado do endereço e permita.', 'audio-capture': ' Nenhum microfone disponível ou ele está em uso por outro app.', 'network': ' Sem internet para o reconhecimento de voz.', 'aborted': ' A escuta foi interrompida.' }[lastVoiceError];
                            IsaacApp.toast(t === 'ERRO NA ESCUTA' && lastVoiceError ? 'Não consegui usar o microfone (' + lastVoiceError + ').' + (why || '') : FALHAS[t]);
                            endInline();
                        }
                    }
                }).observe(a, { childList: true, characterData: true, subtree: true });
            })();
            window.IsaacVoice = {
                toggleInline,
                open: openVoice,
                close: closeVoice,
                isOpen: () => overlayOpen,
                supported: () => !!(window.SpeechRecognition || window.webkitSpeechRecognition)
            };
            document.addEventListener('visibilitychange', () => {
                if (!overlayOpen) return;
                if (document.hidden) stopSphere(); else startSphere();
            });
            document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (overlayOpen) closeVoice(); else if (inlineMode) toggleInline(); });
        })();
