const state = { page: "dashboard", warehouses: [], products: [], inventory: [], capacity: null, capacityTransfer: null, returnToCapacity: false, toastTimer: null, ocrWorker: null };
if(localStorage.getItem("employeeName")==="Alex Morgan")localStorage.setItem("employeeName","Muhammad Hamza");
const titles = {dashboard:"Dashboard",warehouses:"Warehouses",capacity:"Rack capacity",products:"Items","add-product":"Add item",search:"Item search",inventory:"Inventory",movements:"Stock movements",analytics:"Analytics",settings:"Settings"};
const content = document.getElementById("pageContent");
const $ = (selector, root=document) => root.querySelector(selector);
const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const number = (value) => Number(value || 0).toLocaleString();
const emptyImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='90'%3E%3Crect width='100%25' height='100%25' fill='%23edf1f6'/%3E%3Cpath d='M44 50l10-12 9 10 5-6 10 10H44' fill='none' stroke='%23aab6c6' stroke-width='3'/%3E%3Ccircle cx='48' cy='31' r='4' fill='%23aab6c6'/%3E%3C/svg%3E";

async function api(url, options={}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try { message = (await response.json()).detail || message; } catch {}
    throw new Error(message);
  }
  if (response.status === 204) return null;
  return response.json();
}
function notify(message, error=false) {
  const toast = $("#toast"); toast.textContent = message; toast.className = `toast show${error?" error":""}`;
  clearTimeout(state.toastTimer); state.toastTimer = setTimeout(()=>toast.className="toast", 3200);
}
function setLoading() { content.innerHTML = '<div class="loading-state"><span class="spinner"></span>Loading your workspace…</div>'; }
function pageHead(title, subtitle, action="") {
  return `<div class="page-heading"><div><div class="eyebrow">INVENTORY OPERATIONS</div><h1>${title}</h1><p>${subtitle}</p></div><div class="heading-actions">${action}</div></div>`;
}
function productPhoto(url, name="", cls="product-thumb") {
  return `<img class="${cls}" src="${escapeHtml(url||emptyImage)}" alt="${escapeHtml(name)}" onerror="this.src='${emptyImage}'">`;
}
function statusPill(quantity, threshold) {
  if (!quantity) return '<span class="pill pill-red">Out of stock</span>';
  if (quantity <= threshold) return '<span class="pill pill-amber">Low stock</span>';
  return '<span class="pill pill-green">In stock</span>';
}
function locationText(location) {
  return `<div class="location-line"><strong>${escapeHtml(location.warehouse_code)} · ${escapeHtml(location.warehouse_name)}</strong>${escapeHtml(location.rack)} / Aisle ${escapeHtml(location.shelf)} / Row ${escapeHtml(location.row)} / ${escapeHtml(location.pallet)}</div>`;
}
function productRow(product, actions=true) {
  const location = product.locations?.[0];
  return `<tr><td><div class="product-cell">${productPhoto(product.image_url,product.name)}<div><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.code)} · ${escapeHtml(product.brand||product.category)}</small></div></div></td><td>${escapeHtml(product.category)}</td><td><strong>${number(product.quantity)}</strong> ${escapeHtml(product.unit)}</td><td>${location?locationText(location):'<span class="muted-link">No location</span>'}</td><td>${statusPill(product.quantity,product.min_stock)}</td>${actions?`<td><button class="btn btn-sm" data-edit-product="${product.id}">Edit</button> <button class="btn btn-sm btn-danger" data-delete-product="${product.id}">Archive</button></td>`:""}</tr>`;
}
function table(headers, rows, empty="Nothing to show yet.") {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${rows||`<tr><td colspan="${headers.length}"><div class="empty-state">${empty}</div></td></tr>`}</tbody></table></div>`;
}
function warehouseOptions(selected="") {
  return state.warehouses.map(w=>`<option value="${w.id}" ${String(w.id)===String(selected)?"selected":""}>${escapeHtml(w.name)}</option>`).join("");
}
function rackOptions(selected="") {
  return Array.from({length:10},(_,index)=>`<option value="R-${String(index+1).padStart(2,"0")}" ${selected===`R-${String(index+1).padStart(2,"0")}`?"selected":""}>R-${String(index+1).padStart(2,"0")}</option>`).join("");
}
function parseItemLabelText(text) {
  const lines=String(text).split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const findValue=pattern=>lines.map(line=>line.match(pattern)).find(Boolean)?.[1]?.trim()||"";
  const code=findValue(/^[\W_]*(?:(?:[il|]?tem|product)\s*)?(?:code|sku|barcode)\s*[:#=-]\s*(.+)$/i);
  const name=findValue(/^[\W_]*(?:(?:[il|]?tem|product)\s*)?name\s*[:#=-]\s*(.+)$/i);
  const quantityText=findValue(/^(?:qty|quantity|units?)\s*[:#=-]\s*(\d+)\b.*$/i);
  const cartonSizeText=findValue(/^(?:units?\s*(?:per|\/)\s*carton|(?:qty|quantity)\s*(?:per|\/)\s*carton|carton\s*(?:qty|quantity|size)|pack\s*size)\s*[:#=-]\s*(\d+)\b.*$/i);
  return {code,name,quantity:quantityText===""?null:Number(quantityText),unitsPerCarton:cartonSizeText===""?null:Number(cartonSizeText)};
}
async function getOcrWorker() {
  if(!window.Tesseract)throw new Error("The on-device OCR engine could not be loaded. Refresh and try again.");
  if(!state.ocrWorker)state.ocrWorker=window.Tesseract.createWorker("eng",1,{
    workerPath:"/assets/ocr/worker.min.js",
    corePath:"/assets/ocr/tesseract-core-simd-lstm.wasm.js",
    langPath:"/assets/ocr/lang",
    logger:message=>{
      const status=$("#ocrStatus");
      if(status&&message.status==="recognizing text")status.textContent=`Reading label locally… ${Math.round((message.progress||0)*100)}%`;
    }
  });
  try{return await state.ocrWorker;}
  catch(error){state.ocrWorker=null;throw error;}
}
async function scanItemLabel(event) {
  const input=event.currentTarget,file=input.files?.[0],status=$("#ocrStatus");
  if(!file)return;
  if(file.size>10*1024*1024){status.textContent="Choose an image that is 10 MB or smaller.";input.value="";return;}
  status.textContent="Starting on-device label reading…";
  try{
    const worker=await getOcrWorker(),result=await worker.recognize(file),fields=parseItemLabelText(result.data.text),form=$("#productForm");
    const recognized=[];
    if(fields.code){form.elements.namedItem("code").value=fields.code;recognized.push("item code");}
    if(fields.name){form.elements.namedItem("name").value=fields.name;recognized.push("item name");}
    if(fields.quantity!==null){form.elements.namedItem("quantity").value=fields.quantity;recognized.push("quantity");}
    if(fields.unitsPerCarton!==null){form.elements.namedItem("units_per_carton").value=fields.unitsPerCarton;recognized.push("units per carton");}
    status.textContent=recognized.length?`Read ${recognized.join(", ")}. Check the values, then choose the warehouse, aisle and rack.`:"No labeled code, name or quantity was detected. Enter those fields manually.";
  }catch(error){
    status.textContent=`Couldn't read the photo: ${error.message}`;
    notify(error.message,true);
  }
}
async function loadCommon() {
  const [warehouses,products,inventory] = await Promise.all([
    api("/api/warehouses"),api("/api/products"),api("/api/inventory")
  ]);
  state.warehouses=warehouses; state.products=products; state.inventory=inventory;
}
async function navigate(page) {
  if(state.page==="movements"&&page!=="movements")state.returnToCapacity=false;
  state.page=page; $$(".nav-item").forEach(button=>button.classList.toggle("active",button.dataset.page===page));
  $("#pageTitle").textContent=titles[page]||"Dashboard";
  $("#sidebar").classList.remove("open");
  setLoading();
  try { await loadCommon(); await renderPage(); }
  catch(error) { content.innerHTML=`<div class="card empty-state"><strong>Couldn't load this page</strong><p>${escapeHtml(error.message)}</p><button class="btn" data-retry>Try again</button></div>`; }
}
async function renderPage() {
  switch(state.page) {
    case "dashboard": return renderDashboard();
    case "warehouses": return renderWarehouses();
    case "capacity": return renderCapacity();
    case "products": return renderItems();
    case "add-product": return renderAddProduct();
    case "search": return renderSearch();
    case "inventory": return renderInventory();
    case "movements": return renderMovements();
    case "analytics": return renderAnalytics();
    case "settings": return renderSettings();
    default: return renderDashboard();
  }
}
function drawBars(canvas, values, color="#f97316") {
  if (!canvas) return;
  const rect=canvas.getBoundingClientRect(), ratio=window.devicePixelRatio||1;
  canvas.width=Math.max(1,rect.width*ratio);canvas.height=Math.max(1,rect.height*ratio);
  const ctx=canvas.getContext("2d");ctx.scale(ratio,ratio);
  const width=rect.width,height=rect.height,pad={l:31,r:10,t:14,b:28}, plotW=width-pad.l-pad.r,plotH=height-pad.t-pad.b;
  const max=Math.max(1,...values.map(v=>v.value));ctx.font='10px "DM Sans"';ctx.textBaseline="middle";
  for(let i=0;i<4;i++){const y=pad.t+plotH*i/3;ctx.strokeStyle="#343434";ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(width-pad.r,y);ctx.stroke();ctx.fillStyle="#a3a3a3";ctx.textAlign="right";ctx.fillText(Math.round(max*(1-i/3)).toString(),pad.l-7,y);}
  const step=plotW/Math.max(values.length,1),barW=Math.min(36,step*.55);
  values.forEach((v,i)=>{const x=pad.l+step*i+(step-barW)/2,h=plotH*v.value/max;ctx.fillStyle=Array.isArray(color)?color[i%color.length]:color;ctx.beginPath();ctx.roundRect(x,pad.t+plotH-h,barW,h,4);ctx.fill();ctx.fillStyle="#d4d4d4";ctx.textAlign="center";ctx.textBaseline="top";ctx.fillText(v.label.length>9?v.label.slice(0,8)+"…":v.label,pad.l+step*i+step/2,height-19);});
}
function movementRows(items) {
  const place = location => location
    ? `${location.warehouse} · ${location.rack} / Aisle ${location.shelf} / ${location.row} / ${location.pallet}`
    : "—";
  return items.map(m=>`<div class="activity-row"><div class="activity-mark ${m.movement_type==="dispatch"?"dispatch":""}">${m.movement_type==="receive"?"↓":m.movement_type==="dispatch"?"↑":"⇄"}</div><div><strong>${escapeHtml(m.product_name)} · ${m.movement_type==="receive"?"Stock received":m.movement_type==="dispatch"?"Stock dispatched":m.movement_type==="transfer"?"Stock transferred":"Location updated"}</strong><p>${number(m.quantity)} units · ${escapeHtml(m.employee||"Employee")}</p><p>${escapeHtml(place(m.source_location))} → ${escapeHtml(place(m.destination_location))}</p></div><time>${new Date(m.created_at).toLocaleDateString()}</time></div>`).join("");
}
async function renderDashboard() {
  const data=await api("/api/dashboard");
  const employee=localStorage.getItem("employeeName")||"Muhammad Hamza";
  const hour=new Date().getHours();
  const greeting=hour<12?"morning":hour<17?"afternoon":"evening";
  const stats=[
    ["Total warehouses",data.total_warehouses,"⌂",`Across ${data.total_warehouses} operating regions`],
    ["Total items",data.total_products,"◈","Unique active item SKUs"],
    ["Inventory quantity",data.total_quantity,"▦","Units across all locations"],
    ["Low stock items",data.low_stock_count,"⚑","Below minimum threshold"],
    ["Out of stock",data.out_of_stock_count,"⌑","No stock at any location"],
    ["Total racks",data.total_racks,"▤","Across all warehouses"]
  ];
  const bars=data.warehouses.map(w=>({label:w.name,value:w.total_quantity}));
  const rows=data.recent_products.slice(0,5).map(p=>productRow(p,false)).join("");
  content.innerHTML=pageHead(`Good ${greeting}, ${escapeHtml(employee.split(/\s+/)[0])}`,"Here's what's happening across your warehouses today.",'<button class="btn" data-export-overview>↗ &nbsp;Export overview</button><button class="btn btn-primary" data-page-link="add-product">＋ &nbsp;Add item</button>')+
    `<div class="stats-grid dashboard-stats">${stats.map(s=>`<article class="stat-card"><div class="stat-top">${s[0]}<span class="stat-icon">${s[2]}</span></div><div class="stat-value">${number(s[1])}</div><div class="stat-foot">${escapeHtml(s[3])}</div></article>`).join("")}</div>
    <div class="dashboard-grid"><section class="card"><div class="card-header"><div><h2>Inventory overview</h2><p>Current stock by warehouse</p></div><button class="muted-link" data-page-link="analytics">View analytics →</button></div><div class="chart-wrap"><canvas id="overviewChart"></canvas></div></section>
    <section class="card"><div class="card-header"><div><h2>Warehouse distribution</h2><p>Current inventory by warehouse</p></div><button class="muted-link" data-page-link="warehouses">View all →</button></div><div class="warehouse-bars">${data.warehouses.map(w=>`<div class="warehouse-bar-item"><span class="warehouse-name">${escapeHtml(w.name)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(2,Math.round(w.total_quantity/Math.max(1,...data.warehouses.map(x=>x.total_quantity))*100))}%"></div></div><span class="bar-value">${number(w.total_quantity)}</span></div>`).join("")}</div></section></div>
    <div class="dashboard-grid"><section class="card table-card"><div class="table-top"><h2>Recently added items</h2><button class="muted-link" data-page-link="products">View inventory →</button></div>${table(["ITEM","CATEGORY","QUANTITY","STORAGE LOCATION","STATUS"],rows,"No items registered.")}</section>
    <section class="card"><div class="card-header"><div><h2>Low stock alerts</h2><p>Items that need replenishment</p></div><span class="pill pill-amber">${data.low_stock_count+data.out_of_stock_count} alerts</span></div><div>${[...data.out_of_stock,...data.low_stock].slice(0,4).map(p=>`<div class="alert-row"><i class="alert-dot"></i><strong>${escapeHtml(p.name)}</strong><small>${number(p.quantity)} left · ${escapeHtml(p.locations[0]?.warehouse_code||"—")}</small></div>`).join("")||'<div class="empty-state">All items are above their minimum stock levels.</div>'}</div><div class="card-header" style="margin:22px 0 4px"><div><h2>Recent activity</h2><p>Latest stock movements</p></div><button class="muted-link" data-page-link="movements">See all →</button></div><div class="activity-list">${movementRows(data.recent_movements.slice(0,4))||'<div class="empty-state">No stock movements recorded.</div>'}</div></section></div>`;
  drawBars($("#overviewChart"),bars.map(x=>({label:x.label,value:x.value})));
  content.querySelector(".page-heading").insertAdjacentHTML("afterend",`<section class="dashboard-visual" aria-label="Warehouse snapshot"><div class="dashboard-visual-copy"><span class="dashboard-visual-kicker">WAREHOUSE AT A GLANCE</span><strong>Every item has a place.</strong><p>Track stock from receiving to dispatch.</p></div><svg viewBox="0 0 220 130" role="img" aria-labelledby="warehouseArtTitle"><title id="warehouseArtTitle">Warehouse shelves and stocked boxes</title><path d="M18 48 110 12l92 36" fill="none" stroke="#fb923c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><rect x="28" y="46" width="164" height="74" rx="6" fill="#171717" stroke="#454545" stroke-width="2"/><path d="M29 66h162M52 67v48m116-48v48" stroke="#454545" stroke-width="2"/><rect x="68" y="82" width="30" height="30" rx="4" fill="#f97316"/><path d="M68 92h30M83 82v30" stroke="#fed7aa" stroke-width="2"/><rect x="113" y="76" width="34" height="36" rx="4" fill="#facc15"/><path d="M113 88h34m-17-12v36" stroke="#713f12" stroke-width="2"/><circle cx="181" cy="27" r="8" fill="#4ade80"/><circle cx="181" cy="27" r="15" fill="#4ade80" opacity=".15"/></svg></section>`);
}
async function renderWarehouses() {
  content.innerHTML=pageHead("Warehouses","Manage warehouse stock and capacity across your network.",'<button class="btn btn-primary" data-add-warehouse>＋ &nbsp;Add warehouse</button>')+
  `<div class="warehouse-grid">${state.warehouses.map(w=>`<article class="card warehouse-card"><div class="warehouse-card-top"><div><h3>${escapeHtml(w.name)}</h3></div><span class="warehouse-code">${escapeHtml(w.code)}</span></div><div class="warehouse-metrics"><div><strong>${number(w.total_products)}</strong><small>Items</small></div><div><strong>${number(w.total_quantity)}</strong><small>Stock units</small></div><div><strong>${number(w.total_racks)}</strong><small>Racks</small></div></div><div style="text-align:right;margin-top:13px"><button class="btn btn-sm" data-edit-warehouse="${w.id}">Edit name</button></div></article>`).join("")}</div>`;
}
async function renderCapacity() {
  content.innerHTML=pageHead("Rack capacity","See carton usage by warehouse, aisle and rack. Each rack holds 4 cartons; each aisle has 10 racks.")+
  `<section class="card capacity-toolbar"><div class="toolbar"><select id="capacityWarehouseFilter" class="filter-select"><option value="">All warehouses</option>${warehouseOptions()}</select><span class="form-hint">Cartons per item = rounded up quantity ÷ units per carton.</span><button class="btn" id="refreshCapacity">Refresh</button></div></section><div id="capacityContent"><div class="loading-state"><span class="spinner"></span>Calculating rack capacity…</div></div>`;
  $("#capacityWarehouseFilter").addEventListener("change",drawCapacity);
  $("#refreshCapacity").addEventListener("click",loadCapacity);
  await loadCapacity();
}
async function loadCapacity() {
  try{state.capacity=await api("/api/capacity");drawCapacity();}
  catch(error){$("#capacityContent").innerHTML=`<div class="card empty-state">${escapeHtml(error.message)}</div>`;}
}
function drawCapacity() {
  if(!state.capacity)return;
  const warehouseFilter=$("#capacityWarehouseFilter").value;
  const warehouses=state.capacity.warehouses.filter(w=>!warehouseFilter||w.id===Number(warehouseFilter));
  const recommendations=state.capacity.recommendations.map((recommendation,index)=>({recommendation,index})).filter(({recommendation})=>!warehouseFilter||recommendation.source.warehouse_id===Number(warehouseFilter));
  const summary=warehouses.map(warehouse=>`<article class="stat-card"><div class="stat-top">${escapeHtml(warehouse.name)}<span class="stat-icon">⌂</span></div><div class="stat-value">${number(warehouse.used_cartons)} / ${number(warehouse.capacity_cartons)} cartons</div><div class="stat-foot">${warehouse.aisle_count} aisles · ${warehouse.fill_percent}% warehouse capacity used</div></article>`).join("");
  const aisles=warehouses.flatMap(warehouse=>warehouse.aisles.map(aisle=>`<section class="card capacity-aisle"><div class="card-header"><div><h2>${escapeHtml(warehouse.name)} · Aisle ${escapeHtml(aisle.name)}</h2><p>${number(aisle.used_cartons)} / ${number(aisle.capacity_cartons)} cartons · ${aisle.rack_count} racks</p></div><span class="pill ${aisle.used_cartons>aisle.capacity_cartons?"pill-red":"pill-blue"}">${aisle.fill_percent}% full</span></div><div class="capacity-rack-grid">${aisle.racks.map(rack=>`<article class="capacity-rack ${rack.used_cartons>rack.capacity_cartons?"capacity-rack-over":""}"><div class="capacity-rack-top"><strong>${escapeHtml(rack.rack)}</strong><span>${rack.used_cartons} / ${rack.capacity_cartons} cartons</span></div><div class="capacity-meter"><span style="width:${Math.min(100,rack.fill_percent)}%"></span></div><div class="capacity-rack-items">${rack.items.length?rack.items.map(item=>`<small>${escapeHtml(item.code)} · ${item.cartons} carton${item.cartons===1?"":"s"} (${number(item.quantity)} ${escapeHtml(item.unit)})</small>`).join(""):'<small>Empty</small>'}${rack.is_standard_rack?"":'<small class="capacity-warning">Non-standard rack label</small>'}</div>${rack.used_cartons>rack.capacity_cartons?`<span class="pill pill-red">Over by ${rack.used_cartons-rack.capacity_cartons}</span>`:""}</article>`).join("")}</div></section>`)).join("");
  const overflow=recommendations.length?recommendations.map(({recommendation,index})=>`<article class="capacity-recommendation"><div><strong>${escapeHtml(recommendation.source.code)} · ${escapeHtml(recommendation.source.name)}</strong><p>${escapeHtml(recommendation.source.warehouse_name)} · Aisle ${escapeHtml(recommendation.source.aisle)} / ${escapeHtml(recommendation.source.rack)} is ${recommendation.source.used_cartons} of ${recommendation.source.capacity_cartons} cartons (${recommendation.source.excess_cartons} over).</p></div><div class="capacity-targets">${recommendation.destinations.length?recommendation.destinations.map((destination,targetIndex)=>`<div class="capacity-target"><span>Try ${escapeHtml(destination.warehouse_name)} · Aisle ${escapeHtml(destination.aisle)} / ${escapeHtml(destination.rack)} — ${destination.free_cartons} free carton${destination.free_cartons===1?"":"s"}</span><button class="btn btn-sm btn-primary" data-capacity-move="${index}" data-capacity-target="${targetIndex}">Plan move · up to ${number(destination.suggested_quantity)} ${escapeHtml(recommendation.source.unit)}</button></div>`).join(""):'<span class="capacity-warning">No free rack capacity found. Increase warehouse space before moving.</span>'}</div></article>`).join(""):'<div class="empty-state">All racks are within their 4-carton limit.</div>';
  $("#capacityContent").innerHTML=`<div class="stats-grid capacity-summary">${summary||'<div class="card empty-state">No warehouses are configured.</div>'}</div><section class="card capacity-rules"><strong>Capacity rules</strong><span>${state.capacity.cartons_per_rack} cartons per rack</span><span>${state.capacity.racks_per_aisle} racks per aisle</span><span>${state.capacity.cartons_per_aisle} cartons per aisle</span><small>Carton use is calculated separately for each item using its units-per-carton value.</small></section><section class="card capacity-overflow"><div class="card-header"><div><h2>Over-capacity racks & recommended moves</h2><p>Choose a suggested destination, then confirm the stock quantity in the transfer form.</p></div><span class="pill ${recommendations.length?"pill-red":"pill-green"}">${recommendations.length} racks over limit</span></div><div class="capacity-recommendation-list">${overflow}</div></section>${aisles||'<div class="card empty-state">No aisle capacity to display.</div>'}`;
}
async function renderItems() {
  content.innerHTML=pageHead("Items","Your complete item catalog, across every storage location.",'<button class="btn btn-primary" data-page-link="add-product">＋ &nbsp;Add item</button>')+
  `<section class="card" style="padding:14px;margin-bottom:15px"><div class="toolbar"><input id="productFilter" class="input search-input" placeholder="Search name, item ID or barcode"><select id="productWarehouseFilter" class="filter-select"><option value="">All warehouses</option>${warehouseOptions()}</select><select id="productCategoryFilter" class="filter-select"><option value="">All categories</option>${[...new Set(state.products.map(p=>p.category))].sort().map(c=>`<option>${escapeHtml(c)}</option>`).join("")}</select><span id="productCount" class="stat-foot"></span></div></section>
  <section class="card table-card" id="productTable"></section>`;
  const update=()=>{let list=state.products;const q=$("#productFilter").value.toLowerCase(),wh=$("#productWarehouseFilter").value,cat=$("#productCategoryFilter").value;list=list.filter(p=>(!q||`${p.name} ${p.code} ${p.barcode||""}`.toLowerCase().includes(q))&&(!wh||p.locations.some(l=>l.warehouse_id===Number(wh)))&&(!cat||p.category===cat));$("#productCount").textContent=`${list.length} items`;$("#productTable").innerHTML=table(["ITEM","CATEGORY","QUANTITY","STORAGE LOCATION","STATUS","ACTIONS"],list.map(p=>productRow(p)).join(""),"No matching items.");};
  ["productFilter","productWarehouseFilter","productCategoryFilter"].forEach(id=>$("#"+id).addEventListener("input",update));update();
}
function renderAddProduct() {
  content.innerHTML=pageHead("Add an item","Choose a warehouse to get an aisle, rack and row recommendation.")+
  `<form id="productForm" class="card" style="max-width:850px"><div class="form-grid"><div class="form-section-title">ITEM LABEL</div><div class="form-field span-2"><label for="itemLabelPhoto">Take or choose a photo of the item label</label><div class="ocr-upload"><input id="itemLabelPhoto" type="file" name="image" accept="image/*" capture="environment"><span id="ocrStatus" class="form-hint">The photo is read on this device. Use a clear label with Code, Name, Quantity and Units per carton.</span></div></div><div class="form-field"><label>Item code</label><input class="input" name="code" maxlength="32" placeholder="Read from label or generated automatically"></div><div class="form-field"><label>Item name <span class="required">*</span></label><input class="input" name="name" required minlength="2" placeholder="Read from label"></div><div class="form-field"><label>Quantity <span class="required">*</span></label><input id="productQuantity" class="input" name="quantity" type="number" min="0" step="1" required placeholder="Read from label"></div><div class="form-field"><label>Units per carton <span class="required">*</span></label><input id="productUnitsPerCarton" class="input" name="units_per_carton" type="number" min="1" step="1" value="1" required><div class="form-hint">For CAP-0033, enter 1500 if one carton contains 1500 units.</div></div><div class="form-section-title">STORAGE LOCATION</div><div class="form-field span-2"><label>Warehouse <span class="required">*</span></label><select id="productWarehouse" class="select" name="warehouse_id" required><option value="">Select a warehouse</option>${warehouseOptions()}</select></div><div class="form-field"><label>Aisle number <span class="required">*</span></label><input id="productAisle" class="input" name="shelf" required maxlength="30" placeholder="Suggested after choosing a warehouse"></div><div class="form-field"><label>Rack number <span class="required">*</span></label><select id="productRack" class="select" name="rack" required><option value="">Select a rack</option>${rackOptions()}</select></div><div class="form-field"><label>Row number <span class="required">*</span></label><input id="productRow" class="input" name="row" required maxlength="30" placeholder="Suggested after choosing a warehouse"></div><div id="locationRecommendation" class="location-recommendation form-hint span-2" role="status" aria-live="polite">Select a warehouse to receive an aisle, rack and row recommendation.</div><input type="hidden" name="pallet" value="P-01"></div><div class="form-actions"><button type="button" class="btn" data-page-link="products">Cancel</button><button class="btn btn-primary" type="submit">Save item</button></div></form>`;
  $("#itemLabelPhoto").addEventListener("change",scanItemLabel);
  $("#productForm").addEventListener("submit",submitProduct);
  setupLocationRecommendation();
}
function setupLocationRecommendation() {
  const form=$("#productForm");
  const warehouse=form.elements.namedItem("warehouse_id");
  const aisle=form.elements.namedItem("shelf");
  const rack=form.elements.namedItem("rack");
  const row=form.elements.namedItem("row");
  const pallet=form.elements.namedItem("pallet");
  const status=$("#locationRecommendation");
  let requestId=0,timer=0,manualLocation=false,applyingRecommendation=false;

  const markManualLocation=()=>{
    if(applyingRecommendation)return;
    manualLocation=true;
    pallet.value="P-01";
  };
  [aisle,rack,row].forEach(field=>{
    field.addEventListener("input",markManualLocation);
    field.addEventListener("change",markManualLocation);
  });

  const recommend=async()=>{
    const warehouseId=Number(warehouse.value);
    if(!warehouseId){status.textContent="Select a warehouse to receive an aisle, rack and row recommendation.";return;}
    const quantity=Math.max(0,Number(form.elements.namedItem("quantity").value)||0);
    const unitsPerCarton=Math.max(1,Number(form.elements.namedItem("units_per_carton").value)||1);
    const currentRequest=++requestId;
    status.textContent="Checking available aisle, rack and row…";
    try{
      const query=new URLSearchParams({quantity:String(quantity),units_per_carton:String(unitsPerCarton)});
      const suggestion=await api(`/api/warehouses/${warehouseId}/location-recommendation?${query}`);
      if(currentRequest!==requestId||Number(warehouse.value)!==warehouseId)return;
      if(!manualLocation){
        applyingRecommendation=true;
        aisle.value=suggestion.aisle;
        rack.value=suggestion.rack;
        row.value=suggestion.row;
        pallet.value=suggestion.pallet;
        applyingRecommendation=false;
      }
      const prefix=manualLocation?"Suggested location":"Recommended location";
      const fitText=suggestion.fits
        ? `${suggestion.free_cartons} carton${suggestion.free_cartons===1?"":"s"} free.`
        : `Only ${suggestion.free_cartons} carton${suggestion.free_cartons===1?"":"s"} free; split the quantity or choose another rack.`;
      status.textContent=`${prefix}: Aisle ${suggestion.aisle} · Rack ${suggestion.rack} · Row ${suggestion.row}. ${fitText}${manualLocation?" Your selected location was kept.":""}`;
    }catch(error){
      if(currentRequest===requestId)status.textContent=`Couldn't recommend a location: ${error.message} Enter the aisle, rack and row manually.`;
    }
  };
  const scheduleRecommendation=()=>{
    window.clearTimeout(timer);
    timer=window.setTimeout(recommend,200);
  };

  warehouse.addEventListener("change",()=>{manualLocation=false;scheduleRecommendation();});
  form.elements.namedItem("quantity").addEventListener("input",scheduleRecommendation);
  form.elements.namedItem("units_per_carton").addEventListener("input",scheduleRecommendation);
}
async function submitProduct(event) {
  event.preventDefault();const button=$('button[type="submit"]',event.currentTarget);button.disabled=true;button.textContent="Saving…";
  try{const response=await api("/api/products",{method:"POST",body:new FormData(event.currentTarget)});notify(`${response.name} added to inventory.`);await navigate("products");}
  catch(error){notify(error.message,true);button.disabled=false;button.textContent="Save item";}
}
function renderSearch() {
  content.innerHTML=pageHead("Find an item","Search by name, item ID or an image. Results show exact saved locations.")+
  `<div class="search-panel"><section class="card search-option"><h2>Search by name or ID</h2><p>Search your catalog and see stock locations instantly.</p><div class="search-controls"><input id="textSearch" class="input search-input" placeholder="Try “Sooper” or PRD-0001"><select class="filter-select" id="searchWarehouse"><option value="">All warehouses</option>${warehouseOptions()}</select><button id="searchButton" class="btn btn-primary">Search</button></div></section><section class="card search-option"><h2>Match by item image</h2><p>Compare a reference photo against your saved item images. Results use local color and shape similarity—not a configured AI model.</p><form id="imageSearchForm" class="image-drop">Upload a clear item image<input type="file" name="image" accept="image/*" required><select class="filter-select" name="warehouse_id" style="margin-top:11px"><option value="">Search all warehouses</option>${warehouseOptions()}</select><button class="btn" type="submit" style="margin-top:11px">⌕ &nbsp;Find visual matches</button></form></section></div><div id="searchResults"></div>`;
  $("#searchButton").addEventListener("click",runTextSearch);$("#textSearch").addEventListener("keydown",e=>{if(e.key==="Enter")runTextSearch();});
  $("#imageSearchForm").addEventListener("submit",runImageSearch);
  $("#searchResults").innerHTML='<div class="card empty-state">Enter a name or item ID, or upload an image to find saved locations.</div>';
}
async function showSearchResults(products, visual=false) {
  const rows=products.map(p=>`<tr><td><div class="product-cell">${productPhoto(p.image_url,p.name)}<div><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.code)} · ${escapeHtml(p.category)}</small></div></div></td><td>${number(p.quantity)} ${escapeHtml(p.unit)}</td><td>${p.locations.map(locationText).join("<br>")||"No matching locations"}</td>${visual?`<td><span class="match-score">${p.similarity}% match</span></td>`:""}</tr>`).join("");
  $("#searchResults").innerHTML=`<section class="card table-card"><div class="table-top"><h2>${visual?"Visual matches":"Search results"}</h2><span class="stat-foot">${products.length} matching items</span></div>${table(visual?["ITEM","QUANTITY","SAVED STORAGE LOCATIONS","SIMILARITY"]:["ITEM","QUANTITY","SAVED STORAGE LOCATIONS"],rows,"No items matched. Try a broader name search.")}</section>`;
}
async function runTextSearch() {
  try{const q=$("#textSearch").value.trim(),wh=$("#searchWarehouse").value;const query=new URLSearchParams();if(q)query.set("q",q);if(wh)query.set("warehouse_id",wh);const results=await api(`/api/products?${query}`);await showSearchResults(results);}
  catch(error){notify(error.message,true);}
}
async function runImageSearch(event) {
  event.preventDefault();const button=$('button[type="submit"]',event.currentTarget);button.disabled=true;button.textContent="Matching…";
  try{const data=new FormData(event.currentTarget);const results=await api(`/api/search/image${data.get("warehouse_id")?`?warehouse_id=${data.get("warehouse_id")}`:""}`,{method:"POST",body:data});await showSearchResults(results,true);if(!results.length)notify("No saved images could be compared. Try name-based search.",true);}
  catch(error){notify(error.message,true);}finally{button.disabled=false;button.innerHTML="⌕ &nbsp;Find visual matches";}
}
function renderInventory() {
  content.innerHTML=pageHead("Inventory","On-hand quantity and precise location for every stocked item.",'<button class="btn btn-primary" data-page-link="movements">⇄ &nbsp;Record movement</button>')+
  `<section class="card" style="padding:14px;margin-bottom:15px"><div class="toolbar"><input id="inventorySearch" class="input search-input" placeholder="Search inventory"><select id="inventoryWarehouse" class="filter-select"><option value="">All warehouses</option>${warehouseOptions()}</select><select id="inventoryStockFilter" class="filter-select"><option value="">All stock levels</option><option value="low">Low stock</option><option value="out">Out of stock</option></select><span id="inventoryCount" class="stat-foot"></span></div></section><section class="card table-card" id="inventoryTable"></section>`;
  const update=()=>{let rows=state.inventory;const q=$("#inventorySearch").value.toLowerCase(),wh=$("#inventoryWarehouse").value,level=$("#inventoryStockFilter").value;rows=rows.filter(i=>(!q||`${i.name} ${i.code}`.toLowerCase().includes(q))&&(!wh||i.warehouse_id===Number(wh))&&(!level||(level==="out"?i.quantity===0:i.quantity>0&&i.quantity<=i.min_stock)));$("#inventoryCount").textContent=`${rows.length} stock records`;$("#inventoryTable").innerHTML=table(["ITEM","WAREHOUSE","LOCATION","ON HAND","STATUS"],rows.map(i=>`<tr><td><div class="product-cell">${productPhoto(i.image_url,i.name)}<div><strong>${escapeHtml(i.name)}</strong><small>${escapeHtml(i.code)} · ${escapeHtml(i.category)}</small></div></div></td><td>${escapeHtml(i.warehouse_code)}<small style="display:block;color:#929bad;margin-top:3px">${escapeHtml(i.warehouse_name)}</small></td><td>${escapeHtml(i.rack)} / Aisle ${escapeHtml(i.shelf)} / Row ${escapeHtml(i.row)} / ${escapeHtml(i.pallet)}</td><td><strong>${number(i.quantity)}</strong> ${escapeHtml(i.unit)}</td><td>${statusPill(i.quantity,i.min_stock)}</td></tr>`).join(""),"No matching inventory records.");};
  ["inventorySearch","inventoryWarehouse","inventoryStockFilter"].forEach(id=>$("#"+id).addEventListener("input",update));update();
}
function renderMovements() {
  const capacityTransfer=state.capacityTransfer;
  state.capacityTransfer=null;
  const rows=state.inventory.map(i=>`<option value="${i.stock_id}" ${capacityTransfer&&i.stock_id===capacityTransfer.source_stock_id?"selected":""}>${escapeHtml(i.name)} · ${escapeHtml(i.warehouse_code)} / ${escapeHtml(i.shelf)} / ${escapeHtml(i.rack)} · ${i.quantity} ${escapeHtml(i.unit)}</option>`).join("");
  content.innerHTML=pageHead("Stock movements","Receive, dispatch and transfer stock with an auditable movement history.")+
  `<div class="dashboard-grid"><section class="card"><div class="card-header"><div><h2>Record a movement</h2><p>Stock changes are applied immediately and recorded.</p></div></div><form id="movementForm"><div class="form-grid"><div class="form-field span-2"><label>Movement type</label><select class="select" name="movement_type" id="movementType"><option value="receive">Receive stock</option><option value="dispatch">Dispatch stock</option><option value="transfer" ${capacityTransfer?"selected":""}>Transfer stock</option><option value="relocate">Move location</option></select></div><div class="form-field span-2"><label>Item & source stock location</label><select class="select" name="source_stock" id="movementSource"><option value="">Choose an item/location</option>${rows}</select><div class="form-hint">For receiving new stock, choose the item's existing stock location or select an item below.</div></div><div class="form-field" id="receiveProductField" style="display:none"><label>Item to receive</label><select class="select" name="receive_product"><option value="">Select item</option>${state.products.map(p=>`<option value="${p.id}">${escapeHtml(p.code)} — ${escapeHtml(p.name)}</option>`).join("")}</select></div><div class="form-field"><label>Quantity</label><input class="input" name="quantity" type="number" min="1" required value="${capacityTransfer?.quantity||1}"></div><div class="form-field" id="destinationWarehouseField"><label>Destination warehouse</label><select class="select" name="destination_warehouse_id"><option value="">Same as source</option>${warehouseOptions(capacityTransfer?.destination_warehouse_id||"")}</select></div><div class="form-field"><label>Destination rack</label><input class="input" name="rack" value="${escapeHtml(capacityTransfer?.rack||"R-01")}"></div><div class="form-field"><label>Destination aisle</label><input class="input" name="shelf" value="${escapeHtml(capacityTransfer?.aisle||"S-01")}"></div><div class="form-field"><label>Destination row</label><input class="input" name="row" value="01"></div><div class="form-field"><label>Destination pallet</label><input class="input" name="pallet" value="P-01"></div><div class="form-field span-2"><label>Employee</label><input class="input" name="employee_name" value="${escapeHtml(localStorage.getItem("employeeName")||"Muhammad Hamza")}"></div><div class="form-field span-2"><label>Note</label><input class="input" name="note" value="${escapeHtml(capacityTransfer?`Capacity move for ${capacityTransfer.source_code}`:"")}" placeholder="Optional movement note"></div></div><div class="form-actions"><button class="btn btn-primary" type="submit">Record movement</button></div></form></section>
  <section class="card"><div class="card-header"><div><h2>Movement history</h2><p>Recent inventory activity</p></div></div><div class="toolbar" style="margin-bottom:13px"><select id="movementWarehouseFilter" class="filter-select"><option value="">All warehouses</option>${warehouseOptions()}</select><input id="movementDateFrom" class="input" type="date"><input id="movementDateTo" class="input" type="date"></div><div id="movementHistory" class="activity-list"></div></section></div>`;
  const updateMovementFields=()=>{const receiving=$("#movementType").value==="receive",warehouseSelect=$('[name="destination_warehouse_id"]');$("#receiveProductField").style.display=receiving?"block":"none";$("#movementSource").disabled=receiving;$("#destinationWarehouseField").style.display=["receive","transfer","relocate"].includes($("#movementType").value)?"block":"none";warehouseSelect.required=receiving;warehouseSelect.options[0].textContent=receiving?"Choose a warehouse":"Same as source";warehouseSelect.options[0].disabled=receiving;};
  $("#movementType").addEventListener("change",updateMovementFields);updateMovementFields();
  $("#movementForm").addEventListener("submit",submitMovement);loadMovementHistory();
}
async function loadMovementHistory() {
  const params=new URLSearchParams();if($("#movementWarehouseFilter").value)params.set("warehouse_id",$("#movementWarehouseFilter").value);if($("#movementDateFrom").value)params.set("date_from",$("#movementDateFrom").value);if($("#movementDateTo").value)params.set("date_to",$("#movementDateTo").value);
  try{const rows=await api(`/api/movements?${params}`);$("#movementHistory").innerHTML=movementRows(rows)||'<div class="empty-state">No stock movements found for this filter.</div>';}
  catch(error){notify(error.message,true);}
  ["movementWarehouseFilter","movementDateFrom","movementDateTo"].forEach(id=>$("#"+id).onchange=loadMovementHistory);
}
async function submitMovement(event) {
  event.preventDefault();const form=event.currentTarget,button=$('button[type="submit"]',form),data=new FormData(form),type=data.get("movement_type"),source=state.inventory.find(i=>i.stock_id===Number(data.get("source_stock")));
  if(type!=="receive"&&!source){notify("Choose a source stock location.",true);return;}
  const payload={product_id:type==="receive"?Number(data.get("receive_product")):source.product_id,movement_type:type,quantity:Number(data.get("quantity")),source_location_id:type==="receive"?null:source.location_id,destination_warehouse_id:data.get("destination_warehouse_id")?Number(data.get("destination_warehouse_id")):null,rack:data.get("rack"),shelf:data.get("shelf"),row:data.get("row"),pallet:data.get("pallet"),employee_name:data.get("employee_name"),note:data.get("note")};
  if(!payload.product_id){notify("Choose an item for this movement.",true);return;}
  button.disabled=true;button.textContent="Recording…";
  try{await api("/api/movements",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});localStorage.setItem("employeeName",payload.employee_name);notify("Stock movement recorded.");const returnToCapacity=state.returnToCapacity;state.returnToCapacity=false;await navigate(returnToCapacity?"capacity":"movements");}
  catch(error){notify(error.message,true);button.disabled=false;button.textContent="Record movement";}
}
async function renderAnalytics() {
  content.innerHTML=pageHead("Inventory analytics","Explore stock health and movement trends across your warehouses.")+
  `<section class="card" style="padding:13px;margin-bottom:15px"><div class="toolbar"><select id="analyticsWarehouse" class="filter-select"><option value="">All warehouses</option>${warehouseOptions()}</select><label class="stat-foot">From</label><input id="analyticsFrom" type="date" class="input"><label class="stat-foot">To</label><input id="analyticsTo" type="date" class="input"><button class="btn btn-primary" id="applyAnalytics">Apply filters</button></div></section><div id="analyticsContent"><div class="loading-state"><span class="spinner"></span>Calculating inventory analytics…</div></div>`;
  $("#applyAnalytics").addEventListener("click",loadAnalytics);
  await loadAnalytics();
}
async function loadAnalytics() {
  const params=new URLSearchParams();if($("#analyticsWarehouse").value)params.set("warehouse_id",$("#analyticsWarehouse").value);if($("#analyticsFrom").value)params.set("date_from",$("#analyticsFrom").value);if($("#analyticsTo").value)params.set("date_to",$("#analyticsTo").value);
  try{const d=await api(`/api/analytics?${params}`);$("#analyticsContent").innerHTML=`<div class="stats-grid analytics-stat-grid"><article class="stat-card"><div class="stat-top">Total on hand<span class="stat-icon">▦</span></div><div class="stat-value">${number(d.total_quantity)}</div><div class="stat-foot">${d.total_products} active items</div></article><article class="stat-card"><div class="stat-top">Low stock<span class="stat-icon">⚑</span></div><div class="stat-value">${number(d.low_stock_count)}</div><div class="stat-foot">Needs replenishment</div></article><article class="stat-card"><div class="stat-top">Stock received<span class="stat-icon">↓</span></div><div class="stat-value">${number(d.received_quantity)}</div><div class="stat-foot">In selected period</div></article><article class="stat-card"><div class="stat-top">Stock dispatched<span class="stat-icon">↑</span></div><div class="stat-value">${number(d.dispatched_quantity)}</div><div class="stat-foot">In selected period</div></article></div><div class="analytics-grid"><section class="card"><div class="card-header"><div><h2>Warehouse comparison</h2><p>Current stock quantity by warehouse</p></div></div><div class="chart-area"><canvas id="warehouseChart"></canvas></div></section><section class="card"><div class="card-header"><div><h2>Category distribution</h2><p>Stock units grouped by item category</p></div></div><div class="chart-area"><canvas id="categoryChart"></canvas></div></section></div><div class="analytics-grid" style="margin-top:14px"><section class="card table-card"><div class="table-top"><h2>Low stock items</h2></div>${table(["ITEM","CATEGORY","QUANTITY","STORAGE LOCATION","STATUS"],d.low_stock.map(p=>productRow(p,false)).join(""),"No low-stock items.")}</section><section class="card table-card"><div class="table-top"><h2>Highest stock</h2></div>${table(["ITEM","CATEGORY","QUANTITY","STORAGE LOCATION","STATUS"],d.highest_stock.map(p=>productRow(p,false)).join(""),"No stock records.")}</section></div><section class="card table-card" style="margin-top:14px"><div class="table-top"><h2>Movement history</h2><span class="stat-foot">${d.movements.length} records</span></div>${table(["ITEM","MOVEMENT","QUANTITY","EMPLOYEE","DATE"],d.movements.slice(0,15).map(m=>`<tr><td>${escapeHtml(m.product_name)}<small style="display:block;color:#929bad">${escapeHtml(m.product_code)}</small></td><td><span class="pill pill-blue">${escapeHtml(m.movement_type)}</span></td><td>${number(m.quantity)}</td><td>${escapeHtml(m.employee)}</td><td>${new Date(m.created_at).toLocaleString()}</td></tr>`).join(""),"No movements in the selected period.")}</section>`;
    $("#analyticsContent").insertAdjacentHTML("beforeend",`<section class="card table-card" style="margin-top:14px"><div class="table-top"><h2>Out-of-stock products</h2><span class="stat-foot">${d.out_of_stock_count} items</span></div>${table(["ITEM","CATEGORY","QUANTITY","STORAGE LOCATION","STATUS"],d.out_of_stock.map(p=>productRow(p,false)).join(""),"No out-of-stock items.")}</section>`);
    drawBars($("#warehouseChart"),Object.entries(d.warehouse_totals).map(([label,value])=>({label,value})));
    drawBars($("#categoryChart"),Object.entries(d.category_totals).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([label,value])=>({label,value})),["#f97316","#facc15","#22d3ee","#a78bfa","#fb7185","#34d399","#60a5fa","#fb923c"]);
  }catch(error){$("#analyticsContent").innerHTML=`<div class="card empty-state">${escapeHtml(error.message)}</div>`;}
}
async function renderSettings() {
  let health;try{health=await api("/api/health");}catch{health={status:"unavailable"};}
  content.innerHTML=pageHead("Settings","Configure your workspace preferences.")+`<div class="settings-grid"><section class="card"><div class="card-header"><div><h2>Employee profile</h2><p>Used to identify stock movements recorded from this browser.</p></div></div><form id="settingsForm"><div class="form-field"><label>Employee name</label><input class="input" name="employee_name" value="${escapeHtml(localStorage.getItem("employeeName")||"Muhammad Hamza")}" required></div><div class="form-actions"><button class="btn btn-primary">Save preferences</button></div></form></section><section class="card"><div class="card-header"><div><h2>Workspace status</h2><p>Application and data overview</p></div></div><div class="settings-item"><span>API status</span><strong><span class="pill ${health.status==="ok"?"pill-green":"pill-red"}">${escapeHtml(health.status)}</span></strong></div><div class="settings-item"><span>Database</span><strong>SQLite · local</strong></div><div class="settings-item"><span>Image matching</span><strong>Local color + shape similarity</strong></div><div class="settings-item"><span>Active warehouses</span><strong>${state.warehouses.length}</strong></div><div class="settings-item"><span>Registered items</span><strong>${state.products.length}</strong></div><p class="form-hint">Visual matching is a lightweight image similarity fallback. YOLO or CLIP models are not configured.</p></section></div>`;
  $("#settingsForm").addEventListener("submit",event=>{event.preventDefault();localStorage.setItem("employeeName",new FormData(event.currentTarget).get("employee_name"));notify("Employee preference saved.");});
}
function closeModal(backdrop) {
  if(window.matchMedia("(prefers-reduced-motion: reduce)").matches){backdrop.remove();return;}
  if(backdrop.classList.contains("is-closing"))return;
  backdrop.classList.add("is-closing");
  window.setTimeout(()=>backdrop.remove(),180);
}
function openModal(title,body,saveText,submit) {
  document.body.insertAdjacentHTML("beforeend",`<div class="modal-backdrop"><section class="modal"><button class="modal-close" aria-label="Close">×</button><h2>${title}</h2><form id="modalForm">${body}<div class="form-actions"><button type="button" class="btn modal-cancel">Cancel</button><button class="btn btn-primary">${saveText}</button></div></form></section></div>`);
  const backdrop=$(".modal-backdrop");$(".modal-close",backdrop).onclick=()=>closeModal(backdrop);$(".modal-cancel",backdrop).onclick=()=>closeModal(backdrop);backdrop.addEventListener("click",e=>{if(e.target===backdrop)closeModal(backdrop);});$("#modalForm",backdrop).addEventListener("submit",async e=>{e.preventDefault();await submit(new FormData(e.currentTarget),backdrop);});
}
function warehouseForm(warehouse={}) {
  const editing=Boolean(warehouse.id);
  openModal(editing?"Edit warehouse":"Add warehouse",`<div class="form-grid"><div class="form-field"><label>Warehouse ID</label><input class="input" name="code" value="${escapeHtml(warehouse.code||"WH-05")}" ${editing?"readonly required":"required"}></div><div class="form-field"><label>Warehouse name</label><input class="input" name="name" value="${escapeHtml(warehouse.name||"")}" required></div></div>`,editing?"Save changes":"Create warehouse",async(data,backdrop)=>{const payload=Object.fromEntries(data);try{await api(editing?`/api/warehouses/${warehouse.id}`:"/api/warehouses",{method:editing?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});closeModal(backdrop);notify(editing?"Warehouse updated.":"Warehouse created.");await navigate("warehouses");}catch(error){notify(error.message,true);}});
}
function productEdit(product) {
  openModal("Edit item",`<div class="form-grid"><div class="form-field span-2"><label>Item name</label><input class="input" name="name" value="${escapeHtml(product.name)}" required></div><div class="form-field"><label>Category</label><input class="input" name="category" value="${escapeHtml(product.category)}" required></div><div class="form-field"><label>Brand</label><input class="input" name="brand" value="${escapeHtml(product.brand)}"></div><div class="form-field"><label>Barcode</label><input class="input" name="barcode" value="${escapeHtml(product.barcode||"")}"></div><div class="form-field"><label>Minimum stock threshold</label><input class="input" name="min_stock" type="number" min="0" value="${product.min_stock}"></div><div class="form-field"><label>Unit</label><input class="input" name="unit" value="${escapeHtml(product.unit)}"></div><div class="form-field"><label>Units per carton</label><input class="input" name="units_per_carton" type="number" min="1" value="${product.units_per_carton||1}" required></div><div class="form-field span-2"><label>Description</label><textarea class="input" name="description" rows="2">${escapeHtml(product.description)}</textarea></div></div>`,`Save changes`,async(data,backdrop)=>{const payload=Object.fromEntries(data);payload.min_stock=Number(payload.min_stock);payload.units_per_carton=Number(payload.units_per_carton);try{await api(`/api/products/${product.id}`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});closeModal(backdrop);notify("Item details updated.");await navigate("products");}catch(error){notify(error.message,true);}});
}
document.addEventListener("click",async event=>{
  const link=event.target.closest("[data-page], [data-page-link]");if(link){event.preventDefault();navigate(link.dataset.page||link.dataset.pageLink);return;}
  const capacityMove=event.target.closest("[data-capacity-move]");
  if(capacityMove){
    const recommendation=state.capacity?.recommendations[Number(capacityMove.dataset.capacityMove)],destination=recommendation?.destinations[Number(capacityMove.dataset.capacityTarget)];
    if(!recommendation||!destination){notify("This rack recommendation is no longer available. Refresh capacity and try again.",true);return;}
    state.capacityTransfer={source_stock_id:recommendation.source.stock_id,source_code:recommendation.source.code,quantity:destination.suggested_quantity,destination_warehouse_id:destination.warehouse_id,rack:destination.rack,aisle:destination.aisle};
    state.returnToCapacity=true;notify("Transfer form prepared. Confirm the quantity and record the move.");await navigate("movements");return;
  }
  if(event.target.closest("#menuToggle")){$("#sidebar").classList.toggle("open");return;}
  if(event.target.closest("[data-add-warehouse]")){warehouseForm();return;}
  const editWarehouse=event.target.closest("[data-edit-warehouse]");if(editWarehouse){warehouseForm(state.warehouses.find(w=>w.id===Number(editWarehouse.dataset.editWarehouse)));return;}
  const editProduct=event.target.closest("[data-edit-product]");if(editProduct){productEdit(state.products.find(p=>p.id===Number(editProduct.dataset.editProduct)));return;}
  const deleteProduct=event.target.closest("[data-delete-product]");if(deleteProduct){const product=state.products.find(p=>p.id===Number(deleteProduct.dataset.deleteProduct));if(confirm(`Archive item ${product.name}? It will be hidden from active inventory but its movement history is retained.`)){try{await api(`/api/products/${product.id}`,{method:"DELETE"});notify("Item archived.");await navigate("products");}catch(error){notify(error.message,true);}}return;}
  if(event.target.closest("[data-retry]"))navigate(state.page);
  if(event.target.closest("[data-export-overview]")) {
    try {
      const report=await api("/api/dashboard");
      const rows=[["Warehouse","Items","Stock quantity","Racks"],...report.warehouses.map(w=>[w.name,w.total_products,w.total_quantity,w.total_racks])];
      const csv=rows.map(row=>row.map(cell=>`"${String(cell).replace(/"/g,'""')}"`).join(",")).join("\r\n");
      const url=URL.createObjectURL(new Blob([csv],{type:"text/csv"})),link=document.createElement("a");
      link.href=url;link.download="stockroom-warehouse-overview.csv";link.click();URL.revokeObjectURL(url);notify("Warehouse overview exported.");
    } catch(error) { notify(error.message,true); }
  }
  if(event.target.closest(".icon-button")) {
    try {const report=await api("/api/dashboard");notify(`${report.low_stock_count+report.out_of_stock_count} stock alerts · ${report.out_of_stock_count} items out of stock`);}
    catch(error) { notify(error.message,true); }
  }
});
window.addEventListener("resize",()=>{if(state.page==="dashboard")$("#overviewChart")&&drawBars($("#overviewChart"),state.warehouses.map(w=>({label:w.name,value:w.total_quantity})));});
navigate("dashboard");
