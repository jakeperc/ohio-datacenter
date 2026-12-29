// The parts of three.js and camera-controls this site uses. `python tools/vendor.py` bundles them into
// src/vendor/site3d.min.js, which is what the page loads (about 60 KB less than the whole library).
// Using a new THREE name in src/js/? Add it here and run vendor.py again: tools/checks/test_dist_strip.py
// fails until the bundle has it.
export {
  AmbientLight, Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DirectionalLight, DoubleSide,
  EdgesGeometry, Euler, Float32BufferAttribute, Fog, Group, InstancedBufferAttribute, InstancedMesh, LineBasicMaterial,
  LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, NoColorSpace, PerspectiveCamera, Plane, Quaternion,
  Raycaster, RingGeometry, Scene, ShaderMaterial, Sphere, Spherical, TextureLoader, Vector2, Vector3, Vector4, WebGLRenderer,
} from 'three';
export { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
export { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
export { LineMaterial } from 'three/addons/lines/LineMaterial.js';
export { default as CameraControls } from 'camera-controls';
