// Simple equipment proxies follow source transforms; dimensions are illustrative.
// No collisions, measured equipment shape or forces are inferred from them.
import * as THREE from 'three';

const basic = (color, roughness=.6, metalness=0) => new THREE.MeshStandardMaterial({color,roughness,metalness});
function mesh(group, geometry, material, position=[0,0,0]) {
  const object = new THREE.Mesh(geometry, material);
  object.position.fromArray(position); object.castShadow = true; object.receiveShadow = true;
  group.add(object);
  return object;
}
function rod(group, radius, length, position, color, horizontal=false) {
  const geometry = new THREE.CylinderGeometry(radius,radius,length,16);
  if (horizontal) geometry.rotateZ(Math.PI/2);
  return mesh(group, geometry, basic(color,.42,.35), position);
}
function equipment(prop, color) {
  const object = new THREE.Group();
  const steel = 0x9aa3aa, dark = 0x48515d;
  switch (prop.kind) {
    case 'langhantel':
    case 'hantel_w': {
      // Booca geraete.js / geraete_neusport.js: horizontal X-axis,
      // 1.31 m shaft, 0.42 m sleeves and default 0.225 m plates.
      // Weight-specific plate stacks are not inferred.
      rod(object,.014,1.31,[0,0,0],steel,true);
      for (const side of [-1,1]) {
        rod(object,.025,.42,[side*.87,0,0],steel,true);
        rod(object,.225,.065,[side*.7225,0,0],0xa64b42,true);
        rod(object,.225,.045,[side*.7815,0,0],0x456b9d,true);
        rod(object,.035,.045,[side*.84,0,0],steel,true);
      }
      break;
    }
    case 'ca_stange': {
      const height = Math.min(5,Math.max(.1,prop.height ?? 2.42));
      // Booca geraete_komp4.js: origin at middle of 1.90 m bar.
      rod(object,.016,1.90,[0,0,0],steel,true);
      for(const side of [-1,1]) rod(object,.044,height+.10,[side*.95,(.10-height)/2,0],dark);
      break;
    }
    case 'turnmatte':
      mesh(object,new THREE.BoxGeometry(2,.045,Math.min(prop.length??4,8)),basic(0x607e9d),[0,-.026,0]);
      break;
    case 'heberbohle':
      mesh(object,new THREE.BoxGeometry(2.6,.012,1.7),basic(0xb49c7d),[0,-.0035,0]);
      break;
    case 'tennisball':
      mesh(object,new THREE.SphereGeometry(Math.min(prop.radius??.034,.25),14,10),basic(0xb4cf37));
      break;
    case 'schlaeger': {
      // Racket handle is the source origin; head extends +Y, face along Z.
      rod(object,.016,.24,[0,.02,0],0x2c3137);
      rod(object,.014,.22,[0,.22,0],0x466d9e);
      const shape = new THREE.TorusGeometry(.145,.008,8,32); shape.scale(.86,1.12,1);
      mesh(object,shape,basic(0x416a9e),[0,.5,0]);
      const lines=[];
      for(let i=-4;i<=4;i++) {
        const x=i*.024, y=.16*Math.sqrt(Math.max(0,1-(x/.125)**2));
        lines.push(x,.5-y,0,x,.5+y,0);
      }
      for(let i=-5;i<=5;i++) {
        const y=i*.026,x=.125*Math.sqrt(Math.max(0,1-(y/.165)**2));
        lines.push(-x,.5+y,0,x,.5+y,0);
      }
      object.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(lines,3)),new THREE.LineBasicMaterial({color:0xc1c7c9})));
      break;
    }
    default:
      mesh(object,new THREE.SphereGeometry(.023,12,8),basic(color));
  }
  return object;
}

export function createReferencePropsView(scene) {
  const group = new THREE.Group(); scene.add(group);
  let markers = [];
  const colors = [0x43867b, 0xa77532, 0x6267a0, 0xaa5c66];
  function clear() {
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse(object => {
        object.geometry?.dispose();
        if (Array.isArray(object.material)) object.material.forEach(material => material.dispose());
        else object.material?.dispose();
      });
    }
    markers = [];
  }
  function setClip(clip) {
    clear();
    for (const [i, prop] of (clip?.props ?? []).entries()) {
      const color = colors[i % colors.length];
      const visible = time => !prop.visible || (time >= prop.visible[0] && time <= prop.visible[1]);
      const points = clip.frames.filter(frame => visible(frame.time)).map(frame => frame.props?.[i]?.position)
        .filter(point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite))
        .map(point => new THREE.Vector3(...point));
      if (!points.length) continue;
      const marker = equipment(prop,color);
      group.add(marker);
      // Moving equipment gets a light center trajectory. Static bars/platforms
      // do not need a redundant degenerate path.
      if (points.some(point => point.distanceTo(points[0]) > .01)) {
        const path = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({color, transparent:true, opacity:.34}));
        group.add(path);
      }
      markers.push({i, marker, visible});
    }
  }
  return {
    setClip,
    setVisible(visible) { group.visible = visible; },
    applyFrame(frame) {
      for (const {i, marker, visible} of markers) {
        const part = frame.props?.[i];
        marker.visible = !!part && visible(frame.time);
        if (part) {
          marker.position.fromArray(part.position);
          marker.quaternion.fromArray(part.rotation).normalize();
        }
      }
    },
  };
}
