// three.js 版本与 API 探针
var fs = require('fs');
var src = fs.readFileSync('H:/feihong-code/pelican-coast-3d/three.min.js', 'utf8');
var m = src.match(/REVISION=["']([^"']+)["']/);
console.log('THREE_REV=' + (m ? m[1] : 'NOT_FOUND'));
console.log('LEN=' + src.length);
console.log('HEAD=' + JSON.stringify(src.slice(0, 150)));
// 关键 API 存在性
var checks = ['WebGLRenderer', 'PCFSoftShadowMap', 'ACESFilmicToneMapping', 'SRGBColorSpace',
  'DynamicDrawUsage', 'ShaderMaterial', 'TorusGeometry', 'Fog', 'HemisphereLight',
  'DoubleSide', 'ConeGeometry', 'PointsMaterial', 'BufferAttribute', 'Vector3', 'Clock',
  'Group', 'MeshStandardMaterial', 'MeshBasicMaterial', 'Raycaster', 'CanvasTexture'];
checks.forEach(function (c) {
  console.log('HAS_' + c + '=' + (src.indexOf(c) >= 0));
});
