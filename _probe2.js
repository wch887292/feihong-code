// 直接 require three.min.js 探测版本与 API
var THREE = require('H:/feihong-code/pelican-coast-3d/three.min.js');
console.log('REV=' + THREE.REVISION);
console.log('HAS_SRGBColorSpace=' + (THREE.SRGBColorSpace !== undefined));
console.log('HAS_outputColorSpace=' + ('outputColorSpace' in (THREE.WebGLRenderer.prototype || {})));
console.log('HAS_sRGBEncoding=' + (THREE.sRGBEncoding !== undefined));
console.log('HAS_DynamicDrawUsage=' + (THREE.DynamicDrawUsage !== undefined));
console.log('HAS_ACESFilmic=' + (THREE.ACESFilmicToneMapping !== undefined));
console.log('HAS_PCFSoft=' + (THREE.PCFSoftShadowMap !== undefined));
console.log('HAS_Fog=' + (THREE.Fog !== undefined));
console.log('HAS_HemisphereLight=' + (THREE.HemisphereLight !== undefined));
console.log('HAS_Raycaster=' + (THREE.Raycaster !== undefined));
console.log('HAS_CanvasTexture=' + (THREE.CanvasTexture !== undefined));
console.log('HAS_TorusGeometry=' + (THREE.TorusGeometry !== undefined));
console.log('HAS_ConeGeometry=' + (THREE.ConeGeometry !== undefined));
console.log('HAS_BufferAttribute=' + (THREE.BufferAttribute !== undefined));
