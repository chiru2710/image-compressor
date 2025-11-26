const fileInput = document.getElementById('fileInput');
const beforeImg = document.getElementById('beforeImg');
const afterImg = document.getElementById('afterImg');
const origSizeLabel = document.getElementById('origSize');
const origNameLabel = document.getElementById('origName');
const resSizeLabel = document.getElementById('resSize');
const resInfo = document.getElementById('resInfo');
const progress = document.getElementById('progress');
const downloadLink = document.getElementById('downloadLink');

let originalFile = null;
let originalDataURL = null;

fileInput.addEventListener('change', (e)=>{
  const f = e.target.files && e.target.files[0];
  resetResult();
  if(!f) return;
  originalFile = f;
  origNameLabel.textContent = f.name;
  fileToDataURL(f).then(dataURL=>{
    originalDataURL = dataURL;
    beforeImg.src = dataURL;
    origSizeLabel.textContent = humanFileSize(f.size);
  });
});

document.getElementById('processBtn').addEventListener('click', async ()=>{
  if(!originalDataURL || !originalFile){
    alert('Please choose an image file first.');
    return;
  }
  const mode = document.querySelector('input[name="mode"]:checked').value;
  const targetKB = Number(document.getElementById('targetKB').value);
  if(!targetKB || targetKB <= 0){
    alert('Enter a valid target KB value (eg. 150).');
    return;
  }
  progress.textContent = 'Processing...';
  try{
    if(mode === 'decrease') {
      await decreaseToTargetKB(originalDataURL, targetKB*1024);
    } else {
      const maxScale = Math.max(1, Number(document.getElementById('maxScale').value) || 2);
      await increaseToTargetKB(originalDataURL, targetKB*1024, maxScale);
    }
  }catch(err){
    console.error(err);
    alert('Error while processing: ' + (err.message||err));
  } finally {
    progress.textContent = '';
  }
});

document.getElementById('resetBtn').addEventListener('click', ()=>{
  fileInput.value = '';
  resetAll();
});

function resetResult(){
  afterImg.src = '';
  resSizeLabel.textContent = '—';
  resInfo.textContent = '—';
  downloadLink.style.display = 'none';
  progress.textContent = '';
}

function resetAll(){
  resetResult();
  beforeImg.src = '';
  origSizeLabel.textContent = '—';
  origNameLabel.textContent = '—';
  originalFile = null;
  originalDataURL = null;
}

function fileToDataURL(file){
  return new Promise((res,rej)=>{
    const reader = new FileReader();
    reader.onload = ()=>res(reader.result);
    reader.onerror = rej;
    reader.readAsDataURL(file);
  });
}

function dataURLToImage(dataURL){
  return new Promise((res,rej)=>{
    const img = new Image();
    img.onload = ()=>res(img);
    img.onerror = rej;
    img.src = dataURL;
  });
}

function canvasToBlob(canvas, mime = 'image/jpeg', quality = 0.92){
  return new Promise((res)=> canvas.toBlob(blob => res(blob), mime, quality));
}

function humanFileSize(size){
  if(size === 0) return '0 B';
  const i = Math.floor(Math.log(size) / Math.log(1024));
  const units = ['B','KB','MB','GB','TB'];
  return (size / Math.pow(1024, i)).toFixed(i?1:0) + ' ' + units[i];
}

async function decreaseToTargetKB(dataURL, targetBytes){
  const img = await dataURLToImage(dataURL);
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img,0,0);

  let quality = 0.92;
  const floorQuality = 0.05;
  let blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  let size = blob.size;

  if(size <= targetBytes){
    afterImg.src = URL.createObjectURL(blob);
    resInfo.textContent = `Mode: Decrease (no further compression needed)`;
    resSizeLabel.textContent = humanFileSize(size);
    showDownload(blob);
    return;
  }

  while(size > targetBytes && quality > floorQuality){
    quality -= 0.06;
    if(quality < floorQuality) quality = floorQuality;
    blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    size = blob.size;
    progress.textContent = `Trying quality ${(quality*100).toFixed(0)}% → ${humanFileSize(size)}`;
    await new Promise(r=>setTimeout(r,60));
  }

  afterImg.src = URL.createObjectURL(blob);
  resInfo.textContent = `Mode: Decrease — final quality ${(quality*100).toFixed(0)}%`;
  resSizeLabel.textContent = humanFileSize(size);
  showDownload(blob);
}

async function increaseToTargetKB(dataURL, targetBytes, maxScale=2){
  const baseImg = await dataURLToImage(dataURL);
  const step = 0.15;
  let scale = 1 + step;
  if(scale <= 1) scale = 1.15;
  maxScale = Math.max(1, maxScale);

  let lastBlob = null;
  let lastSize = 0;

  while(scale <= maxScale + 0.0001){
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(baseImg.width * scale);
    canvas.height = Math.round(baseImg.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);

    applySharpen(canvas, 0.6);

    const quality = 0.92;
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    const size = blob.size;

    lastBlob = blob;
    lastSize = size;

    progress.textContent = `Scale ${scale.toFixed(2)}x → ${humanFileSize(size)}`;
    if(size >= targetBytes) break;
    scale = +(scale + step).toFixed(2);
    await new Promise(r=>setTimeout(r,60));
  }

  if(!lastBlob) throw new Error('Upscale failed to produce a result.');

  afterImg.src = URL.createObjectURL(lastBlob);

  try{
    const tmpImg = await dataURLToImage(afterImg.src);
    resInfo.textContent = `Mode: Increase — ${tmpImg.width}×${tmpImg.height}`;
  }catch(e){}

  resSizeLabel.textContent = humanFileSize(lastSize);
  showDownload(lastBlob);
}

function applySharpen(canvas, intensity=0.5){
  if(intensity <= 0) return;
  intensity = Math.max(0, Math.min(1, intensity));
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const imgData = ctx.getImageData(0,0,w,h);
  const data = imgData.data;
  const copy = new Uint8ClampedArray(data);
  const amount = 0.6 * intensity;
  const center = 1 + 4*amount;
  const idx = (x,y) => (y*w + x)*4;

  for(let y=1;y<h-1;y++){
    for(let x=1;x<w-1;x++){
      for(let c=0;c<3;c++){
        const centerVal = copy[idx(x,y)+c] * center;
        const left = copy[idx(x-1,y)+c] * (-amount);
        const right = copy[idx(x+1,y)+c] * (-amount);
        const top = copy[idx(x,y-1)+c] * (-amount);
        const bottom = copy[idx(x,y+1)+c] * (-amount);
        let val = centerVal + left + right + top + bottom;
        val = Math.round(Math.max(0, Math.min(255, val)));
        data[idx(x,y)+c] = val;
      }
    }
  }
  ctx.putImageData(imgData,0,0);
}

function showDownload(blob){
  const url = URL.createObjectURL(blob);
  const dl = document.getElementById('downloadLink');
  const btn = document.getElementById('downloadBtn');
  dl.href = url;
  dl.download = generateDownloadName(originalFile ? originalFile.name : 'result.jpg');
  dl.style.display = 'inline-block';
  btn.textContent = 'Download ' + humanFileSize(blob.size);
}

function generateDownloadName(origName){
  const base = (origName || 'image').replace(/\.[^/.]+$/, "");
  const now = new Date();
  const stamp = now.getFullYear().toString().slice(-2) + (now.getMonth()+1).toString().padStart(2,'0') + now.getDate().toString().padStart(2,'0') + '-' + now.getHours().toString().padStart(2,'0') + now.getMinutes().toString().padStart(2,'0');
  return base + '-edited-' + stamp + '.jpg';
}
