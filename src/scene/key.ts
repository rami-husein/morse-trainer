import * as THREE from "three";

/** Free area of the viewport (in CSS pixels) the key should be framed inside. */
export interface ViewRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Procedural classic straight telegraph key rendered with three.js.
 *
 * Layout: the wooden base sits on the y = 0 plane, the pivot is near the back
 * (+z), and the lever extends toward the viewer (-z). Rotating the pivot by a
 * negative angle about x therefore dips the front of the lever.
 */
export class TelegraphKeyScene {
  readonly domElement: HTMLCanvasElement;

  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pivot: THREE.Group;
  private readonly contactMaterial: THREE.MeshStandardMaterial;

  private pressed = false;
  private readonly restAngle = 0;
  private readonly pressedAngle = -0.06;
  /** Exponential smoothing time constant (s); the lever settles (within the snap threshold) in ~38 ms. */
  private readonly smoothing = 0.008;

  // Fixed 3/4 view direction (from the key toward the camera) and framing.
  private readonly viewDirection = new THREE.Vector3(3.1, 2.45, -4.25).normalize();
  private readonly keyCenter = new THREE.Vector3(0, 0.15, -0.15);
  /** Bounding radius used for the whole-viewport fallback when no rect is set. */
  private readonly fitRadius = 2.95;
  /** Approximate world-space extents of the key as seen from the fixed view. */
  private readonly keyWidth = 5.6;
  private readonly keyHeight = 2.6;
  /** Fraction of the free rect the key may occupy. */
  private readonly rectFit = 0.92;
  /** Viewport rect (CSS px) the key must sit inside; null = fall back to whole viewport. */
  private viewRect: ViewRect | null = null;

  private readonly onResize = (): void => this.resize();

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.domElement = this.renderer.domElement;
    this.domElement.style.display = "block";
    this.domElement.style.touchAction = "none";
    container.appendChild(this.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0908);

    const aspect =
      (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight || 1);
    this.camera = new THREE.PerspectiveCamera(34, aspect, 0.1, 100);
    // Position is set by frameCamera() via resize() below.

    // Lighting: soft fill plus one directional key light.
    const hemi = new THREE.HemisphereLight(0xfff0d8, 0x2a1c10, 1.15);
    this.scene.add(hemi);
    this.scene.add(new THREE.AmbientLight(0xffd9a0, 0.25));
    const dir = new THREE.DirectionalLight(0xffe6c0, 2.6);
    dir.position.set(-3, 5, -2.5);
    this.scene.add(dir);
    const rim = new THREE.DirectionalLight(0x8fb4ff, 0.6);
    rim.position.set(4, 2, 3);
    this.scene.add(rim);

    const brass = new THREE.MeshStandardMaterial({
      color: 0xd4a537,
      metalness: 0.8,
      roughness: 0.3,
    });
    const darkBrass = new THREE.MeshStandardMaterial({
      color: 0xb08a2e,
      metalness: 0.75,
      roughness: 0.4,
    });
    const wood = new THREE.MeshStandardMaterial({
      color: 0x5a3620,
      metalness: 0.05,
      roughness: 0.8,
    });
    const woodEdge = new THREE.MeshStandardMaterial({
      color: 0x3b2214,
      metalness: 0.05,
      roughness: 0.85,
    });
    const black = new THREE.MeshStandardMaterial({
      color: 0x111111,
      metalness: 0.1,
      roughness: 0.45,
    });
    this.contactMaterial = new THREE.MeshStandardMaterial({
      color: 0xe0b24a,
      metalness: 0.8,
      roughness: 0.3,
      emissive: 0xff9d1a,
      emissiveIntensity: 0,
    });

    // Dark wooden base (top surface at y = 0).
    const base = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.3, 2.2), wood);
    base.position.set(0, -0.15, 0);
    this.scene.add(base);

    // A thin darker plinth under the base for depth.
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.08, 2.5), woodEdge);
    plinth.position.set(0, -0.34, 0);
    this.scene.add(plinth);

    // Two brass posts holding the pivot axle, near the back (+z).
    const postGeometry = new THREE.CylinderGeometry(0.055, 0.07, 0.46, 20);
    for (const x of [-0.34, 0.34]) {
      const post = new THREE.Mesh(postGeometry, brass);
      post.position.set(x, 0.23, 0.55);
      this.scene.add(post);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), darkBrass);
      cap.position.set(x, 0.46, 0.55);
      this.scene.add(cap);
    }
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.8, 14), darkBrass);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, 0.5, 0.55);
    this.scene.add(axle);

    // Lever assembly, rotating about the pivot at the back.
    this.pivot = new THREE.Group();
    this.pivot.position.set(0, 0.5, 0.55);
    this.scene.add(this.pivot);

    // Brass lever: long thin box running from just behind the pivot to the front (-z).
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.075, 2.15), brass);
    lever.position.set(0, 0, -0.9);
    this.pivot.add(lever);

    // Rounded-ish tail behind the pivot.
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16, 16), brass);
    tail.rotation.z = Math.PI / 2;
    tail.position.set(0, 0, 0.3);
    this.pivot.add(tail);

    // Black round knob on a short brass stem at the front of the lever.
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 16), darkBrass);
    stem.position.set(0, 0.07, -1.62);
    this.pivot.add(stem);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.22, 40), black);
    knob.position.set(0, 0.22, -1.62);
    this.pivot.add(knob);
    const knobTop = new THREE.Mesh(new THREE.SphereGeometry(0.3, 32, 16), black);
    knobTop.scale.set(1, 0.35, 1);
    knobTop.position.set(0, 0.33, -1.62);
    this.pivot.add(knobTop);

    // Contact point under the lever front: a small brass anvil on the base.
    const anvil = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.28, 20), darkBrass);
    anvil.position.set(0, 0.14, -1.28);
    this.scene.add(anvil);
    const contact = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.06, 20), this.contactMaterial);
    contact.position.set(0, 0.31, -1.28);
    this.scene.add(contact);

    // A small contact stud under the lever above the anvil.
    const upperContact = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.07, 16), brass);
    upperContact.position.set(0, -0.07, -1.28);
    this.pivot.add(upperContact);

    // Spring: a few stacked thin torus rings between the lever and the base.
    const ringGeometry = new THREE.TorusGeometry(0.11, 0.022, 8, 24);
    for (let i = 0; i < 4; i++) {
      const ring = new THREE.Mesh(ringGeometry, darkBrass);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.08 + i * 0.1, 0.12);
      this.scene.add(ring);
    }
    const springBase = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.05, 16), darkBrass);
    springBase.position.set(0, 0.025, 0.12);
    this.scene.add(springBase);

    window.addEventListener("resize", this.onResize);
    this.resize();
  }

  setPressed(pressed: boolean): void {
    this.pressed = pressed;
  }

  /**
   * Tell the camera which part of the viewport is free of UI (CSS px) so the
   * whole key is framed inside it. Pass null to frame on the whole viewport.
   */
  setViewRect(rect: ViewRect | null): void {
    this.viewRect = rect;
    this.resize();
  }

  /** Advance the lever animation by dtSeconds and render one frame. */
  update(dtSeconds: number): void {
    const dt = Math.min(Math.max(dtSeconds, 0), 0.1);
    const target = this.pressed ? this.pressedAngle : this.restAngle;
    const k = 1 - Math.exp(-dt / this.smoothing);
    const next = this.pivot.rotation.x + (target - this.pivot.rotation.x) * k;
    this.pivot.rotation.x = Math.abs(target - next) < 0.0005 ? target : next;

    const glow = this.pressed ? 1 : 0;
    this.contactMaterial.emissiveIntensity += (glow - this.contactMaterial.emissiveIntensity) * Math.min(1, dt * 40);

    this.renderer.render(this.scene, this.camera);
  }

  resize(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    if (width === 0 || height === 0) return;
    this.camera.aspect = width / height;
    this.frameCamera(width / height, width, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
  }

  /**
   * Fixed 3/4 view with no orbit controls. When a view rect is set (the free
   * area between the overlaid panels), the camera distance and aim point are
   * chosen so the whole key fits inside that rect — centered in it and shifted
   * left/right as needed. Without a rect (or if it is too small), falls back
   * to fitting the key in the whole viewport slightly below centre.
   */
  private frameCamera(aspect: number, width: number, height: number): void {
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * aspect;

    let distance: number;
    let centerX = 0.5;
    let centerY = aspect >= 1 ? 0.6 : 0.56;

    const rect = this.viewRect;
    if (rect) {
      const left = THREE.MathUtils.clamp(rect.left, 0, width);
      const right = THREE.MathUtils.clamp(rect.right, 0, width);
      const top = THREE.MathUtils.clamp(rect.top, 0, height);
      const bottom = THREE.MathUtils.clamp(rect.bottom, 0, height);
      const rectW = right - left;
      const rectH = bottom - top;
      if (rectW >= 60 && rectH >= 40) {
        // Distance needed to keep the key within the rect horizontally and vertically.
        const dWidth = (this.keyWidth * width) / (2 * tanH * this.rectFit * rectW);
        const dHeight = (this.keyHeight * height) / (2 * tanV * this.rectFit * rectH);
        distance = Math.max(dWidth, dHeight);
        centerX = (left + right) / 2 / width;
        centerY = (top + bottom) / 2 / height;
      } else {
        distance = (this.fitRadius / Math.min(tanV, tanH)) * 1.02;
      }
    } else {
      distance = (this.fitRadius / Math.min(tanV, tanH)) * 1.02;
    }

    // Aim at a point offset from the key centre so the key projects to
    // (centerX, centerY) instead of the middle of the canvas.
    const visibleHeight = 2 * distance * tanV;
    const visibleWidth = visibleHeight * aspect;
    const dx = (centerX - 0.5) * visibleWidth; // world units the key sits right of centre
    const dy = (centerY - 0.5) * visibleHeight; // world units the key sits below centre

    const forward = this.viewDirection.clone().negate();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const rightAxis = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
    const upAxis = new THREE.Vector3().crossVectors(rightAxis, forward).normalize();

    const target = this.keyCenter
      .clone()
      .addScaledVector(upAxis, dy)
      .addScaledVector(rightAxis, -dx);
    this.camera.position.copy(target).addScaledVector(this.viewDirection, distance);
    this.camera.lookAt(target);
  }
}
