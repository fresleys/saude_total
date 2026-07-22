/* =========================================================
   SAÚDE TOTAL — app de acompanhamento de saúde (versão Vercel)
   Armazenamento: localStorage do navegador (por aparelho, sem conta)
   IA: função serverless /api/estimate (usa sua chave da Anthropic no servidor)
   ========================================================= */

/* ---- Shim de storage: mesma interface do window.storage, usando localStorage ---- */
window.storage = {
  async get(key){
    try{
      const v = localStorage.getItem('st_'+key);
      return v!=null ? { key, value:v, shared:false } : null;
    }catch(e){ return null; }
  },
  async set(key, value){
    try{
      localStorage.setItem('st_'+key, value);
      return { key, value, shared:false };
    }catch(e){ return null; }
  },
  async delete(key){
    try{ localStorage.removeItem('st_'+key); return { key, deleted:true, shared:false }; }
    catch(e){ return null; }
  },
  async list(prefix){
    try{
      const p = 'st_'+(prefix||'');
      const keys = Object.keys(localStorage).filter(k=>k.startsWith(p)).map(k=>k.slice(3));
      return { keys, prefix, shared:false };
    }catch(e){ return null; }
  }
};

const KEYS = { profile:'profile', goals:'goals', meals:'meals', workouts:'workouts', measurements:'measurements' };

const EXERCISE_TEMPLATES = {
  A: { label:'A — Peito + Tríceps', exercises:[
    'Supino reto com halteres (pegada neutra)','Supino inclinado 30° com halteres',
    'Crucifixo na máquina (amplitude curta)','Crossover polia média',
    'Tríceps corda na polia','Tríceps testa barra W'
  ]},
  B: { label:'B — Costas + Bíceps', exercises:[
    'Puxada frontal (pegada aberta, à frente)','Remada baixa sentado (pegada neutra)',
    'Remada cavalinho / máquina apoiada','Pulldown braço estendido',
    'Rosca direta barra W','Rosca martelo halteres'
  ]},
  C: { label:'C — Pernas (quadríceps)', exercises:[
    'Agachamento Smith ou Hack','Leg press 45°','Cadeira extensora',
    'Afundo com halteres','Cadeira adutora','Panturrilha em pé'
  ]},
  D: { label:'D — Ombro (reab) + Abdômen', exercises:[
    'Rotação externa com elástico','Elevação lateral (até 60-70°)',
    'Elevação frontal (até altura do peito)','Crucifixo inverso na máquina',
    'Encolhimento de ombros','Face pull na polia','Prancha isométrica'
  ]},
  E: { label:'E — Posterior + Glúteo', exercises:[
    'Stiff com halteres','Mesa flexora','Elevação pélvica (hip thrust)',
    'Cadeira abdutora','Panturrilha sentado','Abdominal infra'
  ]},
  F: { label:'Livre / personalizado', exercises:[] }
};

const ACTIVITY_MULT = {
  sedentario: { v:1.2, label:'Sedentário' },
  leve: { v:1.375, label:'Leve (1-3x/sem)' },
  moderado: { v:1.55, label:'Moderado (rotina atual: HIIT + musculação 5x/sem)' },
  intenso: { v:1.725, label:'Intenso (2x/dia a maior parte da semana)' }
};

let STATE = {
  profile: null,
  goals: null,
  meals: [],
  workouts: [],
  measurements: [],
  tab: 'painel',
  mealSubtab: 'hoje',
  mealAddMode: 'descricao',
  workoutSubtab: 'hoje',
  loading: {},
  pendingEstimate: null,
  pendingImage: null,
  weightChart: null,
  bfChart: null,
};

function todayISO(){ return new Date().toISOString().slice(0,10); }
function uid(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,8); }
function fmt1(n){ return (Math.round(n*10)/10).toString(); }
function fmtDate(iso){
  if(!iso) return '—';
  const [y,m,d]=iso.split('-');
  return `${d}/${m}/${y}`;
}
function daysBetween(a,b){ return Math.round((new Date(b)-new Date(a))/86400000); }

function defaultProfile(){
  return {
    name:'Fresley', sex:'M', height_cm:167, age:43,
    activity:'moderado',
    startDate:'2026-07-20', goalDate:'2026-11-29',
    startWeight:74.4, startBodyFat:26.9,
    targetWeight:68.0, targetBodyFat:17,
    shoulderInjury:true
  };
}
function defaultGoals(){
  return {
    kcal:1900, protein:172, carb:165, fat:60,
    updatedAt:'2026-07-20',
    reasons:['Meta inicial definida a partir da bioimpedância de 20/07/2026 e do plano de recomposição corporal.']
  };
}
function defaultMeasurements(){
  return [{
    id:uid(), date:'2026-07-20', weight:74.4, bodyFatPct:26.9, muscleMass:50.8,
    skeletalMuscle:30.7, visceralFat:7, waist:null, hip:null, whr:0.89, bmi:26.7, tmb:1545, notes:'Bioimpedância inicial (Instituto Gorgeous Life)'
  }];
}

/* ---------------- Storage I/O ---------------- */
async function loadAll(){
  const [profile, goals, meals, workouts, measurements] = await Promise.all([
    safeGet(KEYS.profile, defaultProfile()),
    safeGet(KEYS.goals, defaultGoals()),
    safeGet(KEYS.meals, []),
    safeGet(KEYS.workouts, []),
    safeGet(KEYS.measurements, defaultMeasurements()),
  ]);
  STATE.profile = profile;
  STATE.goals = goals;
  STATE.meals = meals;
  STATE.workouts = workouts;
  STATE.measurements = measurements.sort((a,b)=> a.date.localeCompare(b.date));
}
async function safeGet(key, fallback){
  try{
    const r = await window.storage.get(key, false);
    if(r && r.value){
      return JSON.parse(r.value);
    }
    return fallback;
  }catch(e){
    return fallback;
  }
}
async function persist(key, value){
  try{
    await window.storage.set(key, JSON.stringify(value), false);
    return true;
  }catch(e){
    toast('Erro ao salvar. O armazenamento do navegador pode estar cheio ou bloqueado.');
    return false;
  }
}
async function saveProfile(){ await persist(KEYS.profile, STATE.profile); }
async function saveGoals(){ await persist(KEYS.goals, STATE.goals); }
async function saveMeals(){ await persist(KEYS.meals, STATE.meals); }
async function saveWorkouts(){ await persist(KEYS.workouts, STATE.workouts); }
async function saveMeasurements(){
  STATE.measurements.sort((a,b)=> a.date.localeCompare(b.date));
  await persist(KEYS.measurements, STATE.measurements);
}

/* ---------------- Toast ---------------- */
function toast(msg){
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window.__toastT);
  window.__toastT = setTimeout(()=> el.classList.remove('show'), 2600);
}

/* ---------------- Chamada de IA via função serverless própria ---------------- */
async function callClaudeJSON({system, userContent}){
  const response = await fetch('/api/estimate', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ system, userContent })
  });
  let data;
  try{
    data = await response.json();
  }catch(e){
    if(!response.ok){
      throw new Error(`Servidor respondeu ${response.status}. A função /api/estimate pode não estar publicada — confira em Vercel se a pasta "api" foi enviada e se o deploy foi concluído.`);
    }
    throw new Error('Resposta inesperada do servidor (não veio em JSON).');
  }
  if(!response.ok || data.error){
    throw new Error(data.error || ('Falha na chamada à API ('+response.status+')'));
  }
  return data;
}

const MACRO_SYSTEM_PROMPT = `Você é um nutricionista esportivo. Sua única tarefa é estimar macronutrientes de uma refeição a partir de uma descrição em texto e/ou uma foto.
Responda ESTRITAMENTE em JSON, sem nenhum texto antes ou depois, sem markdown, no formato exato:
{"meal_name":"nome curto da refeição em português","items":[{"name":"item","qty":"quantidade estimada"}],"kcal":numero,"protein_g":numero,"carb_g":numero,"fat_g":numero,"confidence":"alta|media|baixa","notes":"observação curta em português, ex: item de difícil estimativa"}
Use porções brasileiras plausíveis. Números inteiros. Seja realista, não arredonde para números redondos demais. Se a imagem tiver comida em quantidade não usual, ajuste.`;

async function estimateFromDescription(description){
  return callClaudeJSON({
    system: MACRO_SYSTEM_PROMPT,
    userContent: [{ type:'text', text:`Descrição da refeição: ${description}` }]
  });
}
async function estimateFromImage(base64, mediaType, extraText){
  const content = [
    { type:'image', source:{ type:'base64', media_type: mediaType, data: base64 } },
    { type:'text', text: extraText ? `Analise esta refeição na foto. Contexto adicional do usuário: ${extraText}` : 'Analise esta refeição na foto e estime os macronutrientes.' }
  ];
  return callClaudeJSON({ system: MACRO_SYSTEM_PROMPT, userContent: content });
}

function resizeImageFile(file){
  return new Promise((resolve, reject)=>{
    const reader = new FileReader();
    reader.onload = (e)=>{
      const img = new Image();
      img.onload = ()=>{
        const maxDim = 800;
        let w = img.width, h = img.height;
        if(w > h && w > maxDim){ h = Math.round(h*maxDim/w); w = maxDim; }
        else if(h >= w && h > maxDim){ w = Math.round(w*maxDim/h); h = maxDim; }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        resolve({ base64: dataUrl.split(',')[1], mediaType:'image/jpeg', preview:dataUrl });
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
/* ---------------- Agregações ---------------- */
function mealsForDate(dateISO){
  return STATE.meals.filter(m=> m.date === dateISO);
}
function totalsForMeals(list){
  return list.reduce((acc,m)=>{
    acc.kcal += Number(m.kcal)||0;
    acc.protein += Number(m.protein)||0;
    acc.carb += Number(m.carb)||0;
    acc.fat += Number(m.fat)||0;
    return acc;
  }, {kcal:0, protein:0, carb:0, fat:0});
}
function workoutForDate(dateISO){
  return STATE.workouts.find(w=> w.date === dateISO) || null;
}
function latestMeasurement(){
  if(!STATE.measurements.length) return null;
  return STATE.measurements[STATE.measurements.length-1];
}
function measurementWeeksAgo(weeks){
  const target = new Date(); target.setDate(target.getDate() - weeks*7);
  const targetISO = target.toISOString().slice(0,10);
  let best = null;
  for(const m of STATE.measurements){
    if(m.date <= targetISO) best = m;
  }
  return best || STATE.measurements[0] || null;
}

/* ---------------- Recálculo de metas ---------------- */
function computeBMR(profile, weight){
  const {sex, height_cm, age} = profile;
  const base = 10*weight + 6.25*height_cm - 5*age;
  return sex === 'M' ? base + 5 : base - 161;
}

function recalcGoals(){
  const profile = STATE.profile;
  const latest = latestMeasurement();
  if(!latest){
    return { error:'Cadastre ao menos uma medição para recalcular as metas.' };
  }
  const weight = latest.weight;
  const bmr = computeBMR(profile, weight);
  const mult = (ACTIVITY_MULT[profile.activity]||ACTIVITY_MULT.moderado).v;
  const tdee = bmr * mult;

  // taxa de variação semanal (usa medição de ~3 semanas atrás quando disponível)
  const past = measurementWeeksAgo(3);
  let ratePerWeek = null;
  let weeksSpan = 0;
  if(past && past.id !== latest.id){
    weeksSpan = Math.max(daysBetween(past.date, latest.date)/7, 0.5);
    ratePerWeek = (latest.weight - past.weight) / weeksSpan;
  }

  const reasons = [];
  let targetKcal;
  const currentKcal = STATE.goals ? STATE.goals.kcal : Math.round(tdee*0.8);

  if(ratePerWeek === null){
    targetKcal = Math.round(tdee * 0.80);
    reasons.push('Primeira medição de acompanhamento: aplicado déficit padrão de 20% sobre o gasto calórico total estimado (TDEE).');
  } else if(ratePerWeek <= -1.0){
    targetKcal = currentKcal + 200;
    reasons.push(`Você perdeu ${fmt1(Math.abs(ratePerWeek))} kg/semana — acima de 1 kg/semana. Com Mounjaro, perda rápida demais custa massa magra, então as calorias sobem 200 kcal/dia.`);
  } else if(ratePerWeek >= -0.15 && weight > profile.targetWeight + 0.5){
    targetKcal = Math.max(currentKcal - 130, Math.round(bmr*1.05), 1500);
    reasons.push(`A perda desacelerou para ${fmt1(Math.abs(ratePerWeek))} kg/semana (quase estagnada). As calorias caem levemente para reativar o déficit, sem passar do piso de segurança.`);
  } else {
    targetKcal = Math.round(tdee * 0.80);
    reasons.push(`Ritmo de perda saudável (${fmt1(Math.abs(ratePerWeek))} kg/semana). Mantido déficit de ~20% sobre o TDEE recalculado com seu peso atual.`);
  }

  // nunca abaixo de um piso de segurança
  const floor = Math.max(Math.round(bmr*0.95), 1400);
  if(targetKcal < floor){
    targetKcal = floor;
    reasons.push('Ajustado para não ficar abaixo do piso calórico de segurança (perto da sua taxa metabólica basal).');
  }

  const protein = Math.max(Math.round(weight * 2.2), 150);
  const fat = Math.round((targetKcal * 0.25) / 9);
  let carbKcal = targetKcal - protein*4 - fat*9;
  let carb = Math.round(carbKcal / 4);
  if(carb < 80){
    carb = 80;
    reasons.push('Carboidrato ajustado para um mínimo de 80 g/dia — necessário para sustentar o treino de força.');
  }

  reasons.push(`Proteína recalculada para 2,2 g por kg de peso atual (${fmt1(weight)} kg) = ${protein} g/dia — protege massa muscular durante o déficit.`);
  reasons.push(`TMB estimada (Mifflin-St Jeor) com seu peso e idade atuais: ${Math.round(bmr)} kcal. TDEE com nível de atividade "${(ACTIVITY_MULT[profile.activity]||{}).label||profile.activity}": ${Math.round(tdee)} kcal.`);

  return {
    kcal: targetKcal, protein, carb, fat,
    updatedAt: todayISO(),
    reasons,
    bmr: Math.round(bmr), tdee: Math.round(tdee), ratePerWeek
  };
}
/* ---------------- Ícones (inline SVG simples via caracteres) ---------------- */
const NAV_ITEMS = [
  { id:'painel', label:'Painel', ic:'◈' },
  { id:'refeicoes', label:'Refeições', ic:'🍽' },
  { id:'treinos', label:'Treinos', ic:'🏋' },
  { id:'medidas', label:'Medidas', ic:'📏' },
  { id:'metas', label:'Metas', ic:'🎯' },
  { id:'perfil', label:'Perfil', ic:'⚙' },
];

function renderShell(){
  const root = document.getElementById('root');
  root.innerHTML = `
    <button class="menu-toggle" id="menuToggle" aria-label="Abrir menu">☰</button>
    <div class="app-shell">
      <aside class="sidebar" id="sidebar">
        <div class="brand">
          <div class="brand-mark">ST</div>
          <div class="brand-text">
            <div class="t1">Saúde Total</div>
            <div class="t2">Painel pessoal</div>
          </div>
        </div>
        <nav class="nav" id="nav"></nav>
        <div class="sidebar-foot">
          <div class="who"><b>${escapeHtml(STATE.profile.name)}</b><br/>Meta: ${fmtDate(STATE.profile.goalDate)}</div>
          <button class="export-btn" id="btnExport">⭳ Exportar dados (backup)</button>
        </div>
      </aside>
      <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
      <main class="main" id="mainArea"></main>
    </div>
    <div class="toast" id="toast"></div>
  `;
  renderNav();
  document.getElementById('btnExport').addEventListener('click', exportData);
  document.getElementById('menuToggle').addEventListener('click', toggleSidebar);
  document.getElementById('sidebarBackdrop').addEventListener('click', closeSidebar);
}

function toggleSidebar(){
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebarBackdrop').classList.toggle('show');
}
function closeSidebar(){
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('sidebarBackdrop');
  if(sb) sb.classList.remove('open');
  if(bd) bd.classList.remove('show');
}

function renderNav(){
  const nav = document.getElementById('nav');
  nav.innerHTML = NAV_ITEMS.map(item=>`
    <button class="nav-item ${STATE.tab===item.id?'active':''}" data-tab="${item.id}">
      <span class="ic">${item.ic}</span><span>${item.label}</span>
    </button>
  `).join('');
  nav.querySelectorAll('.nav-item').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      STATE.tab = btn.dataset.tab;
      renderNav();
      renderMain();
      closeSidebar();
    });
  });
}

function exportData(){
  const payload = {
    exportado_em: new Date().toISOString(),
    profile: STATE.profile, goals: STATE.goals,
    meals: STATE.meals, workouts: STATE.workouts, measurements: STATE.measurements
  };
  const blob = new Blob([JSON.stringify(payload,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'saude-total-backup-'+todayISO()+'.json';
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  toast('Backup baixado.');
}

function escapeHtml(s){
  return String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function renderMain(){
  const main = document.getElementById('mainArea');
  const renderers = {
    painel: renderPainel,
    refeicoes: renderRefeicoes,
    treinos: renderTreinos,
    medidas: renderMedidas,
    metas: renderMetas,
    perfil: renderPerfil,
  };
  main.innerHTML = '<div></div>';
  (renderers[STATE.tab]||renderPainel)(main);
}

/* ================= PAINEL ================= */
function ringSVG(pct, color){
  const r = 44, c = 2*Math.PI*r;
  const clamped = Math.max(0, Math.min(pct,1));
  const dash = c*clamped;
  return `<svg width="104" height="104" viewBox="0 0 104 104">
    <circle cx="52" cy="52" r="${r}" fill="none" stroke="#EAF0F2" stroke-width="10"/>
    <circle cx="52" cy="52" r="${r}" fill="none" stroke="${color}" stroke-width="10"
      stroke-linecap="round" stroke-dasharray="${dash} ${c-dash}"/>
  </svg>`;
}

function renderPainel(main){
  const t = todayISO();
  const todayMeals = mealsForDate(t);
  const totals = totalsForMeals(todayMeals);
  const goals = STATE.goals;
  const latest = latestMeasurement();
  const first = STATE.measurements[0];
  const workout = workoutForDate(t);
  const daysLeft = daysBetween(t, STATE.profile.goalDate);

  const kcalPct = goals.kcal ? totals.kcal/goals.kcal : 0;
  const weightDelta = latest && first ? (latest.weight - first.weight) : 0;
  const fatDelta = (latest && latest.bodyFatPct!=null && first && first.bodyFatPct!=null) ? (latest.bodyFatPct - first.bodyFatPct) : null;

  main.innerHTML = `
    <div class="topbar">
      <div>
        <h1>Painel</h1>
        <div class="sub">Hoje é ${fmtDate(t)} · ${daysLeft>=0? daysLeft+' dias até a meta ('+fmtDate(STATE.profile.goalDate)+')' : 'meta já passou — hora de reavaliar'}</div>
      </div>
      <div class="today-chip">Peso atual: <b>${latest? fmt1(latest.weight)+' kg' : '—'}</b> · Meta: <b>${fmt1(STATE.profile.targetWeight)} kg</b></div>
    </div>

    <div class="grid g4" style="margin-bottom:16px;">
      <div class="card kpi">
        <div class="lbl">Peso atual</div>
        <div class="val">${latest? fmt1(latest.weight) : '—'} <span style="font-size:14px;color:var(--ink-dim);">kg</span></div>
        <div class="delta ${weightDelta<0?'pos':weightDelta>0?'neg':'neu'}">${latest&&first? (weightDelta<=0?'▼ ':'▲ ')+fmt1(Math.abs(weightDelta))+' kg desde 20/07' : 'sem dados'}</div>
      </div>
      <div class="card kpi">
        <div class="lbl">Gordura corporal</div>
        <div class="val">${latest&&latest.bodyFatPct!=null? fmt1(latest.bodyFatPct) : '—'}<span style="font-size:14px;color:var(--ink-dim);">%</span></div>
        <div class="delta ${fatDelta<0?'pos':fatDelta>0?'neg':'neu'}">${fatDelta!=null? (fatDelta<=0?'▼ ':'▲ ')+fmt1(Math.abs(fatDelta))+' p.p.' : 'sem dados'}</div>
      </div>
      <div class="card kpi">
        <div class="lbl">Massa muscular</div>
        <div class="val">${latest&&latest.muscleMass!=null? fmt1(latest.muscleMass) : '—'} <span style="font-size:14px;color:var(--ink-dim);">kg</span></div>
        <div class="delta ${latest&&first&&latest.muscleMass>=first.muscleMass?'pos':'neg'}">${latest&&first&&latest.muscleMass!=null&&first.muscleMass!=null? ((latest.muscleMass-first.muscleMass)>=0?'▲ +':'▼ ')+fmt1(Math.abs(latest.muscleMass-first.muscleMass))+' kg' : 'sem dados'}</div>
      </div>
      <div class="card kpi">
        <div class="lbl">Gordura visceral</div>
        <div class="val">${latest&&latest.visceralFat!=null? latest.visceralFat : '—'}</div>
        <div class="delta neu">meta ≤ 5</div>
      </div>
    </div>

    <div class="grid g2" style="margin-bottom:16px;">
      <div class="card">
        <h3>Calorias hoje <span class="tag">${todayMeals.length} refeições</span></h3>
        <div class="ring-wrap">
          <div class="ring">
            ${ringSVG(kcalPct, kcalPct>1.05?'var(--red)':'var(--teal)')}
            <div class="center"><div class="n">${Math.round(totals.kcal)}</div><div class="u">/ ${goals.kcal} kcal</div></div>
          </div>
          <div class="macro-bars">
            ${macroRow('Proteína', totals.protein, goals.protein, 'p')}
            ${macroRow('Carboidrato', totals.carb, goals.carb, 'c')}
            ${macroRow('Gordura', totals.fat, goals.fat, 'f')}
          </div>
        </div>
      </div>
      <div class="card">
        <h3>Treino de hoje</h3>
        ${workout ? `
          <div class="badge badge-green" style="margin-bottom:8px;">${EXERCISE_TEMPLATES[workout.day]?.label || workout.day}</div>
          <div class="mini-note">${workout.exercises.length} exercícios registrados.
          ${workout.exercises.some(e=>e.pain==='SIM') ? '<br><span style="color:var(--red);font-weight:600;">⚠ Dor de ombro relatada — reveja o exercício amanhã.</span>':''}</div>
        ` : `
          <div class="empty"><div class="ic">🏋</div>Nenhum treino registrado hoje.</div>
          <button class="btn btn-primary btn-block" id="goTreino">Registrar treino</button>
        `}
      </div>
    </div>

    <div class="card">
      <h3>Evolução do peso (últimas medições)</h3>
      <div class="chart-wrap"><canvas id="miniWeightChart"></canvas></div>
    </div>
  `;
  const goBtn = document.getElementById('goTreino');
  if(goBtn) goBtn.addEventListener('click', ()=>{ STATE.tab='treinos'; renderNav(); renderMain(); });

  drawWeightChart('miniWeightChart', false);
}

function macroRow(label, current, goal, cls){
  const pct = goal? Math.min(current/goal,1)*100 : 0;
  return `<div class="macro-row">
    <div class="top"><span>${label}</span><b>${Math.round(current)} / ${goal} g</b></div>
    <div class="bar-track"><div class="bar-fill ${cls}" style="width:${pct}%"></div></div>
  </div>`;
}
/* ================= REFEIÇÕES ================= */
function renderRefeicoes(main){
  main.innerHTML = `
    <div class="topbar">
      <div><h1>Refeições</h1><div class="sub">Registre por descrição ou foto — a IA estima os macros, você confirma antes de salvar.</div></div>
    </div>
    <div class="segtabs" id="mealSubtabs">
      <button data-v="hoje" class="${STATE.mealSubtab==='hoje'?'active':''}">Hoje</button>
      <button data-v="historico" class="${STATE.mealSubtab==='historico'?'active':''}">Histórico</button>
    </div>
    <div id="mealSubtabContent"></div>
  `;
  document.querySelectorAll('#mealSubtabs button').forEach(b=>{
    b.addEventListener('click', ()=>{ STATE.mealSubtab=b.dataset.v; renderRefeicoes(main); });
  });
  const c = document.getElementById('mealSubtabContent');
  if(STATE.mealSubtab==='hoje') renderMealsToday(c);
  else renderMealsHistory(c);
}

function renderMealsToday(container){
  const t = todayISO();
  const list = mealsForDate(t);
  const totals = totalsForMeals(list);
  container.innerHTML = `
    <div class="grid g2">
      <div class="card">
        <h3>Adicionar refeição</h3>
        <div class="segtabs" id="addModeTabs">
          <button data-v="descricao" class="${STATE.mealAddMode==='descricao'?'active':''}">Por descrição</button>
          <button data-v="foto" class="${STATE.mealAddMode==='foto'?'active':''}">Por foto</button>
        </div>
        <div id="addModeContent"></div>
      </div>
      <div class="card">
        <h3>Hoje <span class="tag">${Math.round(totals.kcal)} kcal</span></h3>
        ${renderMealList(list)}
      </div>
    </div>
  `;
  document.querySelectorAll('#addModeTabs button').forEach(b=>{
    b.addEventListener('click', ()=>{ STATE.mealAddMode=b.dataset.v; STATE.pendingEstimate=null; STATE.pendingImage=null; renderMealsToday(container); });
  });
  const addModeC = document.getElementById('addModeContent');
  if(STATE.mealAddMode==='descricao') renderAddByDescription(addModeC);
  else renderAddByPhoto(addModeC);
  wireMealDeletes(container);
}

function renderMealList(list){
  if(!list.length) return `<div class="empty"><div class="ic">🍽</div>Nenhuma refeição registrada.</div>`;
  return list.slice().reverse().map(m=>`
    <div class="meal-item">
      <div class="mi-left">
        ${m.thumb? `<img class="meal-thumb" src="${m.thumb}"/>` : `<div class="meal-thumb"></div>`}
        <div class="meal-info">
          <div class="name">${escapeHtml(m.name)}</div>
          <div class="meta">${m.time||''} · ${escapeHtml(m.itemsText||'')}</div>
          <div class="macros"><span>P ${Math.round(m.protein)}g</span><span>C ${Math.round(m.carb)}g</span><span>G ${Math.round(m.fat)}g</span></div>
        </div>
      </div>
      <div class="mi-right">
        <div class="kcal-pill">${Math.round(m.kcal)} kcal</div>
        <button class="icon-btn" data-del="${m.id}">🗑</button>
      </div>
    </div>
  `).join('') + `<div class="meal-item" style="border-top:2px solid var(--line);padding-top:10px;">
      <div class="mi-left"><b>Total</b></div>
      <div class="mi-right"><div class="kcal-pill">${Math.round(totalsForMeals(list).kcal)} kcal</div></div>
    </div>`;
}

function wireMealDeletes(container){
  container.querySelectorAll('[data-del]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      STATE.meals = STATE.meals.filter(m=> m.id !== btn.dataset.del);
      await saveMeals();
      toast('Refeição removida.');
      renderMain();
    });
  });
}

function renderAddByDescription(container){
  container.innerHTML = `
    <div class="field">
      <label>Descreva o que você comeu</label>
      <textarea id="descInput" placeholder="Ex: prato feito com bife acebolado, arroz, feijão e salada de alface com tomate">${STATE.pendingEstimate&&STATE.pendingEstimate._source==='desc'? (STATE.pendingEstimate._rawInput||'') : ''}</textarea>
    </div>
    <button class="btn btn-primary btn-block" id="btnEstimateDesc">Estimar macros com IA</button>
    <div id="estimateArea"></div>
  `;
  document.getElementById('btnEstimateDesc').addEventListener('click', async ()=>{
    const desc = document.getElementById('descInput').value.trim();
    if(!desc){ toast('Descreva a refeição primeiro.'); return; }
    await runEstimate({ type:'desc', desc });
  });
  if(STATE.pendingEstimate && STATE.pendingEstimate._source==='desc') renderEstimateResult(document.getElementById('estimateArea'));
}

function renderAddByPhoto(container){
  container.innerHTML = `
    <div class="field">
      <label>Foto da refeição</label>
      <div class="dropzone" id="dropzone">
        ${STATE.pendingImage ? `<img class="preview-img" src="${STATE.pendingImage.preview}"/>` : '📷 Clique para escolher uma foto'}
      </div>
      <input type="file" accept="image/*" id="fileInput" style="display:none;">
    </div>
    <div class="field">
      <label>Contexto adicional (opcional)</label>
      <input type="text" id="photoContext" placeholder="Ex: sem o molho, tirei a pele do frango">
    </div>
    <button class="btn btn-primary btn-block" id="btnEstimatePhoto" ${STATE.pendingImage?'':'disabled'}>Estimar macros com IA</button>
    <div id="estimateArea"></div>
  `;
  const dz = document.getElementById('dropzone');
  const fi = document.getElementById('fileInput');
  dz.addEventListener('click', ()=> fi.click());
  fi.addEventListener('change', async (e)=>{
    const file = e.target.files[0];
    if(!file) return;
    toast('Processando imagem...');
    try{
      const resized = await resizeImageFile(file);
      STATE.pendingImage = resized;
      STATE.pendingEstimate = null;
      renderAddByPhoto(container);
    }catch(err){ toast('Não foi possível ler a imagem.'); }
  });
  const btn = document.getElementById('btnEstimatePhoto');
  if(btn) btn.addEventListener('click', async ()=>{
    const ctx = document.getElementById('photoContext').value.trim();
    await runEstimate({ type:'photo', ctx });
  });
  if(STATE.pendingEstimate && STATE.pendingEstimate._source==='photo') renderEstimateResult(document.getElementById('estimateArea'));
}

async function runEstimate({type, desc, ctx}){
  const area = document.getElementById('estimateArea');
  area.innerHTML = `<div class="ai-result"><span class="loading-dots"><span></span><span></span><span></span></span> Analisando refeição...</div>`;
  try{
    let result;
    if(type==='desc'){
      result = await estimateFromDescription(desc);
      result._source='desc'; result._rawInput=desc;
    } else {
      result = await estimateFromImage(STATE.pendingImage.base64, STATE.pendingImage.mediaType, ctx);
      result._source='photo';
      result._preview = STATE.pendingImage.preview;
    }
    STATE.pendingEstimate = result;
    renderEstimateResult(area);
  }catch(err){
    STATE.pendingEstimate = { meal_name:'Refeição', items:[], kcal:0, protein_g:0, carb_g:0, fat_g:0, notes:'', _source:type==='desc'?'desc':'photo', _rawInput:desc, _error: err.message||'erro desconhecido' };
    if(type==='photo'){ STATE.pendingEstimate._preview = STATE.pendingImage.preview; }
    renderEstimateResult(area, true);
  }
}

function renderEstimateResult(area, manual){
  const r = STATE.pendingEstimate;
  if(!r){ area.innerHTML=''; return; }
  const itemsHtml = (r.items||[]).map(it=> `${escapeHtml(it.name)} (${escapeHtml(it.qty||'')})`).join(' · ');
  area.innerHTML = `
    <div class="ai-result">
      ${r._error ? `<div class="warn-box red" style="margin-bottom:12px;">Não consegui estimar automaticamente (${escapeHtml(r._error)}). Preencha os valores manualmente abaixo.</div>` : ''}
      ${(!manual && !r._error) ? `<div class="badge badge-teal" style="margin-bottom:8px;">Confiança: ${escapeHtml(r.confidence||'—')}</div>` : ''}
      <div class="field"><label>Nome da refeição</label><input id="rName" value="${escapeHtml(r.meal_name||'Refeição')}"></div>
      <div class="items">${itemsHtml || 'Ajuste os itens manualmente se necessário.'}</div>
      <div class="macro-edit">
        <div class="field"><label>Kcal</label><input id="rKcal" type="number" value="${Math.round(r.kcal||0)}"></div>
        <div class="field"><label>Proteína (g)</label><input id="rProt" type="number" value="${Math.round(r.protein_g||0)}"></div>
        <div class="field"><label>Carbo (g)</label><input id="rCarb" type="number" value="${Math.round(r.carb_g||0)}"></div>
        <div class="field"><label>Gordura (g)</label><input id="rFat" type="number" value="${Math.round(r.fat_g||0)}"></div>
      </div>
      ${r.notes? `<div class="mini-note">💬 ${escapeHtml(r.notes)}</div>` : ''}
      <div style="display:flex;gap:10px;margin-top:12px;">
        <button class="btn btn-primary" id="btnSaveMeal">Salvar refeição</button>
        <button class="btn btn-ghost" id="btnDiscardMeal">Descartar</button>
      </div>
    </div>
  `;
  document.getElementById('btnSaveMeal').addEventListener('click', saveMealFromEstimate);
  document.getElementById('btnDiscardMeal').addEventListener('click', ()=>{
    STATE.pendingEstimate=null; STATE.pendingImage=null; renderMain();
  });
}

async function saveMealFromEstimate(){
  const r = STATE.pendingEstimate;
  const now = new Date();
  const meal = {
    id: uid(),
    date: todayISO(),
    time: now.toTimeString().slice(0,5),
    name: document.getElementById('rName').value.trim() || 'Refeição',
    itemsText: (r.items||[]).map(it=>it.name).join(', '),
    kcal: Number(document.getElementById('rKcal').value)||0,
    protein: Number(document.getElementById('rProt').value)||0,
    carb: Number(document.getElementById('rCarb').value)||0,
    fat: Number(document.getElementById('rFat').value)||0,
    source: r._source,
    thumb: r._preview || null,
  };
  STATE.meals.push(meal);
  await saveMeals();
  STATE.pendingEstimate = null; STATE.pendingImage = null;
  toast('Refeição salva.');
  renderMain();
}

function renderMealsHistory(container){
  const dates = [...new Set(STATE.meals.map(m=>m.date))].sort().reverse();
  if(!dates.length){
    container.innerHTML = `<div class="card"><div class="empty"><div class="ic">🍽</div>Ainda sem histórico de refeições.</div></div>`;
    return;
  }
  container.innerHTML = dates.map(d=>{
    const list = mealsForDate(d);
    const totals = totalsForMeals(list);
    return `<div class="card" style="margin-bottom:14px;">
      <h3>${fmtDate(d)} ${d===todayISO()?'(hoje)':''} <span class="tag">${Math.round(totals.kcal)} kcal · P${Math.round(totals.protein)} C${Math.round(totals.carb)} G${Math.round(totals.fat)}</span></h3>
      ${renderMealList(list)}
    </div>`;
  }).join('');
  wireMealDeletes(container);
}
/* ================= TREINOS ================= */
let workoutDraft = null;

function renderTreinos(main){
  main.innerHTML = `
    <div class="topbar">
      <div><h1>Treinos</h1><div class="sub">Divisão de 5 dias adaptada para ombro protegido. Registre cargas para acompanhar sua progressão.</div></div>
    </div>
    <div class="segtabs" id="woSubtabs">
      <button data-v="hoje" class="${STATE.workoutSubtab==='hoje'?'active':''}">Hoje</button>
      <button data-v="historico" class="${STATE.workoutSubtab==='historico'?'active':''}">Histórico</button>
    </div>
    <div id="woSubtabContent"></div>
  `;
  document.querySelectorAll('#woSubtabs button').forEach(b=>{
    b.addEventListener('click', ()=>{ STATE.workoutSubtab=b.dataset.v; renderTreinos(main); });
  });
  const c = document.getElementById('woSubtabContent');
  if(STATE.workoutSubtab==='hoje') renderWorkoutToday(c);
  else renderWorkoutHistory(c);
}

function blankSet(){ return { reps:'', weight:'' }; }
function blankExercise(name){ return { name, sets:[blankSet(),blankSet(),blankSet()], pain:'NÃO' }; }

function renderWorkoutToday(container){
  const t = todayISO();
  const existing = workoutForDate(t);
  if(!workoutDraft || workoutDraft.date !== t){
    workoutDraft = existing ? JSON.parse(JSON.stringify(existing)) : { date:t, day:'A', exercises:[], notes:'' };
    if(!existing) applyTemplate(workoutDraft.day);
  }

  container.innerHTML = `
    <div class="card">
      <h3>Treino de ${fmtDate(t)} ${existing? '<span class="tag">já salvo — editando</span>':''}</h3>
      <div class="row2">
        <div class="field">
          <label>Divisão do dia</label>
          <select id="daySelect">
            ${Object.keys(EXERCISE_TEMPLATES).map(k=>`<option value="${k}" ${workoutDraft.day===k?'selected':''}>${EXERCISE_TEMPLATES[k].label}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Observações do dia</label>
          <input id="woNotes" value="${escapeHtml(workoutDraft.notes||'')}" placeholder="Ex: dormi mal, treino mais fraco hoje">
        </div>
      </div>
      <div id="exerciseList"></div>
      <div style="display:flex;gap:10px;margin-top:6px;">
        <button class="btn btn-ghost btn-sm" id="btnAddExercise">+ Adicionar exercício</button>
      </div>
      <div style="margin-top:16px;display:flex;gap:10px;">
        <button class="btn btn-primary" id="btnSaveWorkout">Salvar treino do dia</button>
        ${existing? `<button class="btn btn-danger" id="btnDeleteWorkout">Excluir treino</button>` : ''}
      </div>
    </div>
  `;
  renderExerciseList();

  document.getElementById('daySelect').addEventListener('change', (e)=>{
    workoutDraft.day = e.target.value;
    if(!workoutDraft.exercises.length || confirm('Trocar o dia vai recarregar o template de exercícios. Continuar?')){
      applyTemplate(workoutDraft.day);
    }
    renderWorkoutToday(container);
  });
  document.getElementById('woNotes').addEventListener('input', (e)=>{ workoutDraft.notes = e.target.value; });
  document.getElementById('btnAddExercise').addEventListener('click', ()=>{
    const name = prompt('Nome do exercício:');
    if(name && name.trim()){
      workoutDraft.exercises.push(blankExercise(name.trim()));
      renderExerciseList();
    }
  });
  document.getElementById('btnSaveWorkout').addEventListener('click', async ()=>{
    const idx = STATE.workouts.findIndex(w=>w.date===t);
    const record = { id: existing? existing.id : uid(), ...workoutDraft };
    if(idx>=0) STATE.workouts[idx]=record; else STATE.workouts.push(record);
    await saveWorkouts();
    toast('Treino salvo.');
    renderMain();
  });
  const delBtn = document.getElementById('btnDeleteWorkout');
  if(delBtn) delBtn.addEventListener('click', async ()=>{
    if(!confirm('Excluir o treino de hoje?')) return;
    STATE.workouts = STATE.workouts.filter(w=>w.date!==t);
    await saveWorkouts();
    workoutDraft = null;
    toast('Treino excluído.');
    renderMain();
  });
}

function applyTemplate(dayKey){
  const tpl = EXERCISE_TEMPLATES[dayKey];
  workoutDraft.exercises = (tpl.exercises||[]).map(n=>blankExercise(n));
}

function renderExerciseList(){
  const el = document.getElementById('exerciseList');
  if(!el) return;
  if(!workoutDraft.exercises.length){
    el.innerHTML = `<div class="empty"><div class="ic">🏋</div>Nenhum exercício ainda. Adicione abaixo.</div>`;
    return;
  }
  el.innerHTML = workoutDraft.exercises.map((ex,i)=>`
    <div class="exercise-card">
      <div class="ex-head">
        <div class="ex-name">${escapeHtml(ex.name)}</div>
        <div style="display:flex;gap:8px;align-items:center;">
          <select class="pain-select" data-pain="${i}">
            <option value="NÃO" ${ex.pain==='NÃO'?'selected':''}>Sem dor</option>
            <option value="LEVE" ${ex.pain==='LEVE'?'selected':''}>Dor leve</option>
            <option value="SIM" ${ex.pain==='SIM'?'selected':''}>Dor no ombro</option>
          </select>
          <button class="icon-btn" data-rmex="${i}">🗑</button>
        </div>
      </div>
      <table class="sets-table">
        <thead><tr><th>Série</th><th>Reps</th><th>Carga (kg)</th></tr></thead>
        <tbody>
          ${ex.sets.map((s,si)=>`
            <tr>
              <td style="text-align:center;color:var(--ink-dim);">${si+1}</td>
              <td><input type="number" data-ex="${i}" data-set="${si}" data-field="reps" value="${s.reps}"></td>
              <td><input type="number" data-ex="${i}" data-set="${si}" data-field="weight" value="${s.weight}"></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      <button class="btn btn-ghost btn-sm" style="margin-top:8px;" data-addset="${i}">+ série</button>
    </div>
  `).join('');

  el.querySelectorAll('[data-pain]').forEach(sel=>{
    sel.addEventListener('change', (e)=>{ workoutDraft.exercises[+sel.dataset.pain].pain = e.target.value; });
  });
  el.querySelectorAll('[data-rmex]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      workoutDraft.exercises.splice(+btn.dataset.rmex,1);
      renderExerciseList();
    });
  });
  el.querySelectorAll('[data-addset]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      workoutDraft.exercises[+btn.dataset.addset].sets.push(blankSet());
      renderExerciseList();
    });
  });
  el.querySelectorAll('input[data-ex]').forEach(inp=>{
    inp.addEventListener('input', ()=>{
      const ex = +inp.dataset.ex, si=+inp.dataset.set, f=inp.dataset.field;
      workoutDraft.exercises[ex].sets[si][f] = inp.value;
    });
  });
}

function renderWorkoutHistory(container){
  const list = STATE.workouts.slice().sort((a,b)=> b.date.localeCompare(a.date));
  if(!list.length){
    container.innerHTML = `<div class="card"><div class="empty"><div class="ic">🏋</div>Nenhum treino registrado ainda.</div></div>`;
    return;
  }
  container.innerHTML = `<div class="card"><table class="dtable">
    <thead><tr><th>Data</th><th>Divisão</th><th>Exercícios</th><th>Dor no ombro</th><th></th></tr></thead>
    <tbody>
      ${list.map(w=>{
        const painCount = w.exercises.filter(e=>e.pain==='SIM').length;
        return `<tr>
          <td>${fmtDate(w.date)}</td>
          <td>${EXERCISE_TEMPLATES[w.day]?.label || w.day}</td>
          <td>${w.exercises.length}</td>
          <td>${painCount>0? `<span class="badge badge-red">${painCount} exercício(s)</span>` : `<span class="badge badge-green">Sem dor</span>`}</td>
          <td><button class="icon-btn" data-delw="${w.id}">🗑</button></td>
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>`;
  container.querySelectorAll('[data-delw]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      if(!confirm('Excluir este treino?')) return;
      STATE.workouts = STATE.workouts.filter(w=>w.id!==btn.dataset.delw);
      await saveWorkouts();
      renderMain();
    });
  });
}
/* ================= MEDIDAS ================= */
function renderMedidas(main){
  main.innerHTML = `
    <div class="topbar">
      <div><h1>Medidas</h1><div class="sub">Registre a cada 2-4 semanas, sempre em jejum, pela manhã.</div></div>
    </div>
    <div class="grid g2" style="align-items:start;">
      <div class="card">
        <h3>Nova medição</h3>
        <div class="field"><label>Data</label><input type="date" id="mDate" value="${todayISO()}"></div>
        <div class="row2">
          <div class="field"><label>Peso (kg)</label><input type="number" step="0.1" id="mWeight"></div>
          <div class="field"><label>Gordura corporal (%)</label><input type="number" step="0.1" id="mBF"></div>
        </div>
        <div class="row2">
          <div class="field"><label>Massa muscular (kg)</label><input type="number" step="0.1" id="mMuscle"></div>
          <div class="field"><label>Músculo esquelético (kg)</label><input type="number" step="0.1" id="mSkeletal"></div>
        </div>
        <div class="row2">
          <div class="field"><label>Gordura visceral (grau)</label><input type="number" id="mVisceral"></div>
          <div class="field"><label>IMC (opcional)</label><input type="number" step="0.1" id="mBMI"></div>
        </div>
        <div class="row2">
          <div class="field"><label>Cintura (cm, no umbigo)</label><input type="number" step="0.1" id="mWaist"></div>
          <div class="field"><label>Quadril (cm)</label><input type="number" step="0.1" id="mHip"></div>
        </div>
        <div class="field"><label>Notas</label><input type="text" id="mNotes" placeholder="Ex: aparelho da academia, jejum de 10h"></div>
        <button class="btn btn-primary btn-block" id="btnSaveMeasure">Salvar medição</button>
      </div>
      <div class="card">
        <h3>Evolução do peso</h3>
        <div class="chart-wrap"><canvas id="fullWeightChart"></canvas></div>
      </div>
    </div>
    <div class="card" style="margin-top:16px;">
      <h3>Evolução da gordura corporal (%)</h3>
      <div class="chart-wrap"><canvas id="bfChart"></canvas></div>
    </div>
    <div class="card" style="margin-top:16px;">
      <h3>Histórico completo</h3>
      ${renderMeasurementTable()}
    </div>
  `;
  document.getElementById('btnSaveMeasure').addEventListener('click', saveMeasurementFromForm);
  drawWeightChart('fullWeightChart', true);
  drawBFChart('bfChart');
  wireMeasurementDeletes(main);
}

function renderMeasurementTable(){
  const list = STATE.measurements.slice().sort((a,b)=> b.date.localeCompare(a.date));
  if(!list.length) return `<div class="empty"><div class="ic">📏</div>Sem medições ainda.</div>`;
  return `<table class="dtable">
    <thead><tr><th>Data</th><th>Peso</th><th>Gordura %</th><th>Músculo</th><th>Visceral</th><th>WHR</th><th></th></tr></thead>
    <tbody>
      ${list.map(m=>`<tr>
        <td>${fmtDate(m.date)}</td>
        <td>${m.weight!=null?fmt1(m.weight)+' kg':'—'}</td>
        <td>${m.bodyFatPct!=null?fmt1(m.bodyFatPct)+'%':'—'}</td>
        <td>${m.muscleMass!=null?fmt1(m.muscleMass)+' kg':'—'}</td>
        <td>${m.visceralFat!=null?m.visceralFat:'—'}</td>
        <td>${m.whr!=null?fmt1(m.whr):'—'}</td>
        <td><button class="icon-btn" data-delm="${m.id}">🗑</button></td>
      </tr>`).join('')}
    </tbody>
  </table>`;
}
function wireMeasurementDeletes(main){
  main.querySelectorAll('[data-delm]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      if(!confirm('Excluir esta medição?')) return;
      STATE.measurements = STATE.measurements.filter(m=>m.id!==btn.dataset.delm);
      await saveMeasurements();
      renderMain();
    });
  });
}

async function saveMeasurementFromForm(){
  const weight = parseFloat(document.getElementById('mWeight').value);
  if(!weight){ toast('Informe ao menos o peso.'); return; }
  const waist = parseFloat(document.getElementById('mWaist').value) || null;
  const hip = parseFloat(document.getElementById('mHip').value) || null;
  const entry = {
    id: uid(),
    date: document.getElementById('mDate').value || todayISO(),
    weight,
    bodyFatPct: parseFloat(document.getElementById('mBF').value) || null,
    muscleMass: parseFloat(document.getElementById('mMuscle').value) || null,
    skeletalMuscle: parseFloat(document.getElementById('mSkeletal').value) || null,
    visceralFat: parseFloat(document.getElementById('mVisceral').value) || null,
    bmi: parseFloat(document.getElementById('mBMI').value) || null,
    waist, hip,
    whr: (waist && hip) ? Math.round((waist/hip)*100)/100 : null,
    notes: document.getElementById('mNotes').value.trim(),
  };
  STATE.measurements.push(entry);
  await saveMeasurements();
  toast('Medição salva.');
  renderMain();
}

/* ---------------- Charts ---------------- */
function destroyChart(ref){
  if(STATE[ref]){ try{ STATE[ref].destroy(); }catch(e){} STATE[ref]=null; }
}
function drawWeightChart(canvasId, full){
  const canvas = document.getElementById(canvasId);
  if(!canvas || typeof Chart==='undefined') return;
  const data = STATE.measurements.slice().sort((a,b)=>a.date.localeCompare(b.date));
  const points = full? data : data.slice(-8);
  const key = canvasId==='miniWeightChart' ? 'weightChart' : 'weightChartFull';
  destroyChart(key);
  if(!points.length) return;
  STATE[key] = new Chart(canvas.getContext('2d'), {
    type:'line',
    data:{
      labels: points.map(p=>fmtDate(p.date)),
      datasets:[
        { label:'Peso (kg)', data: points.map(p=>p.weight), borderColor:'#2E8B96', backgroundColor:'rgba(46,139,150,.12)', tension:.3, fill:true, pointRadius:3 },
        { label:'Meta', data: points.map(()=>STATE.profile.targetWeight), borderColor:'#C77D2E', borderDash:[5,5], pointRadius:0, borderWidth:1.5 }
      ]
    },
    options:{
      responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{ display:true, labels:{ boxWidth:10, font:{size:11} } } },
      scales:{ y:{ ticks:{font:{size:11}} }, x:{ ticks:{font:{size:10}} } }
    }
  });
}
function drawBFChart(canvasId){
  const canvas = document.getElementById(canvasId);
  if(!canvas || typeof Chart==='undefined') return;
  const data = STATE.measurements.slice().sort((a,b)=>a.date.localeCompare(b.date)).filter(p=>p.bodyFatPct!=null);
  destroyChart('bfChart');
  if(!data.length) return;
  STATE.bfChart = new Chart(canvas.getContext('2d'), {
    type:'line',
    data:{
      labels: data.map(p=>fmtDate(p.date)),
      datasets:[{ label:'Gordura corporal (%)', data:data.map(p=>p.bodyFatPct), borderColor:'#8B5CB3', backgroundColor:'rgba(139,92,179,.12)', tension:.3, fill:true, pointRadius:3 }]
    },
    options:{
      responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{ display:false } },
      scales:{ y:{ ticks:{font:{size:11}} }, x:{ ticks:{font:{size:10}} } }
    }
  });
}
/* ================= METAS ================= */
let pendingRecalc = null;

function renderMetas(main){
  const g = STATE.goals;
  main.innerHTML = `
    <div class="topbar">
      <div><h1>Metas</h1><div class="sub">As metas recalculam com base nas suas medições mais recentes — não são fixas.</div></div>
    </div>
    <div class="grid g4" style="margin-bottom:16px;">
      <div class="card kpi"><div class="lbl">Calorias/dia</div><div class="val">${g.kcal}</div></div>
      <div class="card kpi"><div class="lbl">Proteína</div><div class="val">${g.protein}<span style="font-size:14px;"> g</span></div></div>
      <div class="card kpi"><div class="lbl">Carboidrato</div><div class="val">${g.carb}<span style="font-size:14px;"> g</span></div></div>
      <div class="card kpi"><div class="lbl">Gordura</div><div class="val">${g.fat}<span style="font-size:14px;"> g</span></div></div>
    </div>
    <div class="card">
      <h3>Recalcular metas <span class="tag">última atualização: ${fmtDate(g.updatedAt)}</span></h3>
      <div class="mini-note">O recálculo usa sua medição mais recente, seu perfil (idade, altura, sexo, nível de atividade) e a taxa de variação de peso das últimas semanas — seguindo a regra: perder mais de 1 kg/semana aumenta as calorias; estagnar reduz.</div>
      <button class="btn btn-primary" id="btnRecalc" style="margin-top:12px;">Recalcular metas com meus dados</button>
      <div id="recalcArea"></div>
    </div>
    <div class="card" style="margin-top:16px;">
      <h3>Por que essas metas? (última justificativa)</h3>
      <ul class="reason-list">${(g.reasons||[]).map(r=>`<li>${escapeHtml(r)}</li>`).join('')}</ul>
    </div>
  `;
  document.getElementById('btnRecalc').addEventListener('click', ()=>{
    const result = recalcGoals();
    const area = document.getElementById('recalcArea');
    if(result.error){
      area.innerHTML = `<div class="warn-box red">${escapeHtml(result.error)}</div>`;
      return;
    }
    pendingRecalc = result;
    area.innerHTML = `
      <div class="recalc-compare">
        <div class="recalc-col"><div class="rc-lbl">Meta atual</div>
          ${recalcLine('Calorias', g.kcal)}${recalcLine('Proteína', g.protein+' g')}${recalcLine('Carbo', g.carb+' g')}${recalcLine('Gordura', g.fat+' g')}
        </div>
        <div class="recalc-arrow">→</div>
        <div class="recalc-col new"><div class="rc-lbl">Meta proposta</div>
          ${recalcLine('Calorias', result.kcal)}${recalcLine('Proteína', result.protein+' g')}${recalcLine('Carbo', result.carb+' g')}${recalcLine('Gordura', result.fat+' g')}
        </div>
      </div>
      <ul class="reason-list">${result.reasons.map(r=>`<li>${escapeHtml(r)}</li>`).join('')}</ul>
      <button class="btn btn-primary" id="btnApplyRecalc" style="margin-top:10px;">Aplicar novas metas</button>
    `;
    document.getElementById('btnApplyRecalc').addEventListener('click', async ()=>{
      STATE.goals = { kcal:result.kcal, protein:result.protein, carb:result.carb, fat:result.fat, updatedAt:result.updatedAt, reasons:result.reasons };
      await saveGoals();
      toast('Metas atualizadas.');
      renderMain();
    });
  });
}
function recalcLine(label, val){
  return `<div class="recalc-row"><span>${label}</span><b>${val}</b></div>`;
}

/* ================= PERFIL ================= */
function renderPerfil(main){
  const p = STATE.profile;
  main.innerHTML = `
    <div class="topbar"><div><h1>Perfil</h1><div class="sub">Esses dados alimentam o cálculo de metas e o cronograma.</div></div></div>
    <div class="grid g2" style="align-items:start;">
      <div class="card">
        <h3>Dados pessoais</h3>
        <div class="row2">
          <div class="field"><label>Nome</label><input id="pName" value="${escapeHtml(p.name)}"></div>
          <div class="field"><label>Sexo</label><select id="pSex"><option value="M" ${p.sex==='M'?'selected':''}>Masculino</option><option value="F" ${p.sex==='F'?'selected':''}>Feminino</option></select></div>
        </div>
        <div class="row2">
          <div class="field"><label>Altura (cm)</label><input type="number" id="pHeight" value="${p.height_cm}"></div>
          <div class="field"><label>Idade</label><input type="number" id="pAge" value="${p.age}"></div>
        </div>
        <div class="field"><label>Nível de atividade</label>
          <select id="pActivity">${Object.keys(ACTIVITY_MULT).map(k=>`<option value="${k}" ${p.activity===k?'selected':''}>${ACTIVITY_MULT[k].label}</option>`).join('')}</select>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--ink-dim);margin-bottom:14px;">
          <input type="checkbox" id="pShoulder" ${p.shoulderInjury?'checked':''}> Tenho lesão de ombro ativa (ajusta recomendações de treino)
        </label>
        <button class="btn btn-primary" id="btnSaveProfile">Salvar dados pessoais</button>
      </div>
      <div class="card">
        <h3>Metas de longo prazo</h3>
        <div class="row2">
          <div class="field"><label>Data de início</label><input type="date" id="pStart" value="${p.startDate}"></div>
          <div class="field"><label>Data da meta</label><input type="date" id="pGoalDate" value="${p.goalDate}"></div>
        </div>
        <div class="row2">
          <div class="field"><label>Peso alvo (kg)</label><input type="number" step="0.1" id="pTargetW" value="${p.targetWeight}"></div>
          <div class="field"><label>Gordura corporal alvo (%)</label><input type="number" step="0.1" id="pTargetBF" value="${p.targetBodyFat}"></div>
        </div>
        <button class="btn btn-primary" id="btnSaveGoalsProfile">Salvar metas de longo prazo</button>
        <div class="section-title">Zona de risco</div>
        <button class="btn btn-danger btn-block" id="btnResetAll">Apagar todos os dados do app</button>
      </div>
    </div>
  `;
  document.getElementById('btnSaveProfile').addEventListener('click', async ()=>{
    p.name = document.getElementById('pName').value.trim() || 'Usuário';
    p.sex = document.getElementById('pSex').value;
    p.height_cm = Number(document.getElementById('pHeight').value) || p.height_cm;
    p.age = Number(document.getElementById('pAge').value) || p.age;
    p.activity = document.getElementById('pActivity').value;
    p.shoulderInjury = document.getElementById('pShoulder').checked;
    await saveProfile();
    toast('Dados pessoais salvos.');
    renderShell(); renderMain();
  });
  document.getElementById('btnSaveGoalsProfile').addEventListener('click', async ()=>{
    p.startDate = document.getElementById('pStart').value || p.startDate;
    p.goalDate = document.getElementById('pGoalDate').value || p.goalDate;
    p.targetWeight = Number(document.getElementById('pTargetW').value) || p.targetWeight;
    p.targetBodyFat = Number(document.getElementById('pTargetBF').value) || p.targetBodyFat;
    await saveProfile();
    toast('Metas de longo prazo salvas.');
    renderShell(); renderMain();
  });
  document.getElementById('btnResetAll').addEventListener('click', async ()=>{
    if(!confirm('Isso apaga TODOS os dados do app (perfil, metas, refeições, treinos, medidas). Não pode ser desfeito. Continuar?')) return;
    if(!confirm('Tem certeza mesmo? Considere exportar um backup antes.')) return;
    STATE.profile = defaultProfile();
    STATE.goals = defaultGoals();
    STATE.meals = [];
    STATE.workouts = [];
    STATE.measurements = defaultMeasurements();
    await Promise.all([saveProfile(), saveGoals(), saveMeals(), saveWorkouts(), saveMeasurements()]);
    toast('Dados apagados.');
    renderShell(); renderMain();
  });
}
/* ================= INIT ================= */
async function boot(){
  const root = document.getElementById('root');
  root.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:Inter,sans-serif;color:#5B7080;">Carregando seus dados...</div>`;
  await loadAll();
  renderShell();
  renderMain();
}

document.addEventListener('DOMContentLoaded', boot);
