// Mis Apps: pinta el cuadro de interruptores y manda las órdenes a la API (ver Program.cs).
"use strict";

// ---------- Estado de la página ----------
let lstEstados = [];
let strFiltro = "todas";                 // todas, encendidas, apagadas o publicadas
let strCategoria = "";                   // "" = todas las categorías
let bCargado = false;
let strFichaId = "";                     // app de la ficha abierta
let strPorParar = "";                    // app cuya tecla espera la segunda pulsación
let dtPorParar = 0;
let temporizadorParar, temporizadorCarga, temporizadorAviso;
let strPintado = "";
const setOcupadas = new Set();           // apps con una orden en curso
const setEncendiendo = new Set();        // de esas, las que tienen en curso la orden de arrancar
const setAbrirAlArrancar = new Set();    // apps que hay que abrir en cuanto contesten
const dicEsperando = new Map();          // apps encendidas desde aquí que aún no contestan: Id -> última señal de vida
const dicFallos = new Map();             // Id -> qué ha fallado

const I_ESPERA_NORMAL = 4000;            // cada cuánto se mira el estado (ms)
const I_ESPERA_ARRANCANDO = 2000;        // lo mismo, si hay algo encendiéndose
const I_MARGEN_FALLO = 20000;            // si se cierra y en este tiempo no contesta, se da por fallida
const NOMBRES_ESTADO = { enMarcha: "Encendida", arrancando: "Encendiéndose", parada: "Apagada", enlace: "Publicada" };
const PALABRAS_SIN_SIGLA = new Set(["de", "del", "la", "el", "los", "las", "y", "en", "al", "a"]);

const FuncionEl = strId => document.getElementById(strId);
const FuncionBuscarApp = strId => lstEstados.find(e => e.app.id === strId);
const FuncionNombre = strId => FuncionBuscarApp(strId)?.app.nombre ?? strId;
const FuncionRuta = (strId, strResto) => `/api/apps/${encodeURIComponent(strId)}/${strResto}`;

// ---------- Ayudas ----------
/** Todo lo que viene de la API pasa por aquí antes de ir al HTML. */
function FuncionEscapar(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

/** Para buscar sin importar tildes ni mayúsculas. */
function FuncionNormalizar(s) { return String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }

function FuncionEsteEquipo() { return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname); }

/** Desde el móvil (otra máquina de la red) «localhost:PUERTO» no sirve: se usa la IP del PC y el
 *  puerto+1, que Windows redirige a la app (netsh portproxy, ver abrir_red_local.ps1). */
function FuncionUrl(strUrl) {
  if (!/^https?:\/\//i.test(strUrl || "")) return "";       // solo páginas web, nunca javascript: ni file:
  if (FuncionEsteEquipo()) return strUrl;
  return strUrl.replace(/\/\/(localhost|127\.0\.0\.1):(\d+)/, (_, h, p) => `//${location.hostname}:${Number(p) + 1}`);
}

function FuncionTieneWeb(e) { return !!FuncionUrl(e.app.url) && e.app.tipo !== "base" && e.app.tipo !== "servicio"; }

/** «arrancando» también cuando el script ya acabó pero la app todavía no contesta. */
function FuncionEstado(e) {
  if (e.strEstado === "parada" && (dicEsperando.has(e.app.id) || setEncendiendo.has(e.app.id))) return "arrancando";
  return e.strEstado;
}

/** Siglas de la tecla. Si varias coinciden (Mis Finanzas, Mis Fotos) se añade la primera letra que las distingue: MFi, MFo. */
function FuncionSiglas(lstApps) {
  const dicGrupos = new Map(), dicSiglas = new Map();
  for (const a of lstApps) {
    const lst = String(a.nombre).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const lstUtiles = lst.filter(p => !PALABRAS_SIN_SIGLA.has(p.toLowerCase()));
    const p = lstUtiles.length ? lstUtiles : lst.length ? lst : ["?"];
    const bVarias = p.length > 1;
    const strSiglas = bVarias ? (p[0][0] + p[1][0]).toUpperCase() : p[0][0].toUpperCase() + p[0].slice(1, 2);
    dicGrupos.set(strSiglas, [...(dicGrupos.get(strSiglas) || []), { strId: a.id, strResto: bVarias ? p[1].slice(1) : p[0].slice(2) }]);
  }
  for (const [strSiglas, lst] of dicGrupos) {
    if (lst.length === 1) { dicSiglas.set(lst[0].strId, strSiglas); continue; }
    let iLetra = 0;
    while (iLetra < 12 && new Set(lst.map(x => x.strResto[iLetra])).size < lst.length) iLetra++;
    lst.forEach((x, i) => dicSiglas.set(x.strId, strSiglas + (iLetra < 12 ? x.strResto[iLetra] ?? "" : i + 1)));
  }
  return dicSiglas;
}

function FuncionDesde(e) {
  if (!e.dtArrancada) return "";
  const dt = new Date(e.dtArrancada);
  const strHora = dt.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  const dtHoy = new Date(), dtAyer = new Date(); dtAyer.setDate(dtAyer.getDate() - 1);
  if (dt.toDateString() === dtHoy.toDateString()) return `Desde las ${strHora}`;
  if (dt.toDateString() === dtAyer.toDateString()) return `Desde ayer, ${strHora}`;
  return `Desde el ${dt.toLocaleDateString("es-ES", { day: "numeric", month: "short" })}, ${strHora}`;
}

/** Apps encendidas que dependen de esta. */
function FuncionLaUsan(strId) { return lstEstados.filter(e => (e.app.requiere || []).includes(strId) && e.strEstado === "enMarcha").map(e => e.app.nombre); }

function FuncionLista(lst) { return new Intl.ListFormat("es", { type: "conjunction" }).format(lst); }

// ---------- Leer el estado ----------
async function FuncionCargar() {
  clearTimeout(temporizadorCarga);
  try {
    const respuesta = await fetch("/api/apps", { cache: "no-store" });
    if (!respuesta.ok) throw new Error(respuesta.status);
    lstEstados = await respuesta.json();
    bCargado = true;
    FuncionEl("sinServidor").hidden = true;
    FuncionRevisarArranques();
    FuncionPintar();
  } catch (ex) {
    FuncionEl("sinServidor").hidden = false;
    if (!bCargado) FuncionEl("lista").innerHTML = '<p class="vacio">En cuanto conteste, aparecerán aquí tus apps.</p>';
  }
  clearTimeout(temporizadorCarga);
  const bAlgoArranca = dicEsperando.size > 0 || lstEstados.some(e => e.strEstado === "arrancando");
  temporizadorCarga = setTimeout(FuncionTurno, bAlgoArranca ? I_ESPERA_ARRANCANDO : I_ESPERA_NORMAL);
}

/** Con la pestaña escondida no se pregunta, salvo que se esté esperando a que algo arranque. */
function FuncionTurno() {
  if (document.hidden && dicEsperando.size === 0) { temporizadorCarga = setTimeout(FuncionTurno, I_ESPERA_NORMAL); return; }
  FuncionCargar();
}

/** Mira las que se encendieron desde aquí: si ya contestan se abren, y si se cayeron se avisa. */
function FuncionRevisarArranques() {
  for (const e of lstEstados) if (e.strEstado === "enMarcha") dicFallos.delete(e.app.id);
  for (const [strId, dtSenal] of dicEsperando) {
    const e = FuncionBuscarApp(strId);
    if (!e) { dicEsperando.delete(strId); setAbrirAlArrancar.delete(strId); continue; }
    if (e.strEstado === "enMarcha") {
      dicEsperando.delete(strId);
      if (setAbrirAlArrancar.delete(strId)) FuncionAbrir(strId);
      else FuncionAviso(`${e.app.nombre}, encendida.`);
    }
    else if (e.strEstado === "arrancando" || setOcupadas.has(strId)) dicEsperando.set(strId, Date.now());
    else if (Date.now() - dtSenal > I_MARGEN_FALLO) FuncionApuntarFallo(strId, "Se ha cerrado al arrancar o no contesta.");
  }
}

function FuncionApuntarFallo(strId, strMotivo) {
  dicEsperando.delete(strId);
  setAbrirAlArrancar.delete(strId);
  dicFallos.set(strId, strMotivo);
  FuncionAviso(`${FuncionNombre(strId)} no se ha encendido.`, "Ver registro", () => FuncionVerFicha(strId, true));
}

/** Abre la app. Si el navegador no deja abrir la pestaña (pasa en el iPhone), se ofrece un botón. */
function FuncionAbrir(strId) {
  const strUrl = FuncionUrl(FuncionBuscarApp(strId)?.app.url);
  if (!strUrl) return;
  const ventana = window.open(strUrl, "_blank");
  if (ventana) ventana.opener = null;
  else FuncionAviso(`${FuncionNombre(strId)}, encendida.`, "Entrar", () => window.open(strUrl, "_blank", "noopener"), 20000);
}

// ---------- Pintar ----------
/** Apps que pasan los filtros, y cuál abriría la tecla Intro. */
function FuncionFiltrar() {
  const strTexto = FuncionNormalizar(FuncionEl("buscar").value.trim());
  const lstTrozos = strTexto.split(/\s+/).filter(Boolean);
  const lstVisibles = lstEstados.filter(e => {
    const strEstado = e.strEstado;
    if (strFiltro === "encendidas" && strEstado !== "enMarcha") return false;
    if (strFiltro === "apagadas" && strEstado !== "parada" && strEstado !== "arrancando") return false;
    if (strFiltro === "publicadas" && strEstado !== "enlace") return false;
    if (strCategoria && e.app.categoria !== strCategoria) return false;
    const strTodo = FuncionNormalizar([e.app.nombre, e.app.descripcion, e.app.tecnologia, e.app.categoria, e.app.puerto || ""].join(" "));
    return lstTrozos.every(t => strTodo.includes(t));
  });
  let destino = null;
  if (strTexto) {
    // Primero la que empieza igual, luego la que lo lleva en el nombre; a igualdad, la que tiene página y luego la encendida
    const FuncionPuntos = e => {
      const strNombre = FuncionNormalizar(e.app.nombre);
      return (strNombre.startsWith(strTexto) ? 0 : strNombre.split(/[^\p{L}\p{N}]+/u).some(p => p.startsWith(strTexto)) ? 2 : strNombre.includes(strTexto) ? 4 : 6)
        + (FuncionTieneWeb(e) ? 0 : 1) + (e.strEstado === "enMarcha" ? 0 : .5);
    };
    destino = [...lstVisibles].sort((a, b) => FuncionPuntos(a) - FuncionPuntos(b))[0] ?? null;
  }
  return { lstVisibles, destino };
}

function FuncionPintar() {
  if (!bCargado) return;
  const { lstVisibles, destino } = FuncionFiltrar();
  const dicSiglas = FuncionSiglas(lstEstados.map(e => e.app));

  // Recuentos y categorías
  const iEncendidas = lstEstados.filter(e => e.strEstado === "enMarcha").length;
  const iPublicadas = lstEstados.filter(e => e.strEstado === "enlace").length;
  const iApagadas = lstEstados.length - iEncendidas - iPublicadas;
  const FuncionRecuento = (strClave, iCuantas, strUna, strVarias) => iCuantas === 0 && strClave === "publicadas" ? "" :
    `<button class="recuento ${strClave === "encendidas" ? "grande" : ""}" data-accion="filtro" data-valor="${strClave}" data-foco="f-${strClave}"
      aria-pressed="${strFiltro === strClave}"><b>${iCuantas}</b> ${iCuantas === 1 ? strUna : strVarias}</button>`;
  FuncionCambiarHtml("recuentos", FuncionRecuento("encendidas", iEncendidas, "encendida", "encendidas")
    + FuncionRecuento("apagadas", iApagadas, "apagada", "apagadas")
    + FuncionRecuento("publicadas", iPublicadas, "web publicada", "webs publicadas")
    + (strFiltro !== "todas" ? '<button class="enlace" data-accion="filtro" data-valor="todas" data-foco="f-todas">Ver todas</button>' : ""));

  const lstCategorias = [...new Set(lstEstados.map(e => e.app.categoria))];
  if (strCategoria && !lstCategorias.includes(strCategoria)) strCategoria = "";
  FuncionCambiarHtml("categorias", ["", ...lstCategorias].map(c =>
    `<button class="categoria" data-accion="categoria" data-valor="${FuncionEscapar(c)}" data-foco="c-${FuncionEscapar(c)}" aria-pressed="${strCategoria === c}">${FuncionEscapar(c || "Todas")}</button>`).join(""));

  // Qué hará Intro
  FuncionEl("pista").textContent = !destino ? "" : "Intro: " + FuncionVerboIntro(destino).replace(/^./, c => c.toLowerCase());

  // Las tres zonas
  const lstLuces = lstVisibles.filter(e => e.strEstado === "enMarcha");
  const lstWebs = lstLuces.filter(FuncionTieneWeb), lstDetras = lstLuces.filter(e => !FuncionTieneWeb(e));
  const lstApagadas = lstVisibles.filter(e => e.strEstado === "parada" || e.strEstado === "arrancando");
  const lstPublicadas = lstVisibles.filter(e => e.strEstado === "enlace");
  const bSinFiltros = strFiltro === "todas" && !strCategoria && !FuncionEl("buscar").value.trim();

  let strHtml = "";
  if (lstLuces.length) strHtml += `<section class="placa" aria-label="Encendidas" style="--columnas:${FuncionColumnas(lstWebs.length, 290)};--columnas-detras:${FuncionColumnas(lstDetras.length, 290)}">
    ${lstWebs.length ? `<div class="ventanas">${lstWebs.map(e => FuncionLuz(e, dicSiglas, destino)).join("")}</div>` : ""}
    ${lstDetras.length ? `<div class="ventanas">${lstDetras.map(e => FuncionLuzDetras(e, dicSiglas, destino)).join("")}</div>` : ""}</section>`;
  else if (bSinFiltros || strFiltro === "encendidas" && !lstVisibles.length && iEncendidas === 0) strHtml += '<p class="placa-apagada">Todo apagado. Pulsa una tecla para encender una app.</p>';

  if (lstApagadas.length) {
    // Por categoría, en el orden de apps.json
    const dicGrupos = new Map();
    for (const e of lstApagadas) dicGrupos.set(e.app.categoria, [...(dicGrupos.get(e.app.categoria) || []), e]);
    strHtml += `<section class="apagadas" aria-label="Apagadas">${[...dicGrupos].map(([strNombre, lst]) =>
      `<div class="grupo"><h2>${FuncionEscapar(strNombre)}</h2>${lst.map(e => FuncionFila(e, dicSiglas, destino)).join("")}</div>`).join("")}</section>`;
  }
  if (lstPublicadas.length) strHtml += `<section class="publicadas"><h2>Webs publicadas</h2>${lstPublicadas.map(e =>
    `<a class="publicada ${e === destino ? "destino" : ""}" href="${FuncionEscapar(FuncionUrl(e.app.url))}" target="_blank" rel="noopener" data-foco="abrir-${FuncionEscapar(e.app.id)}"><b>${FuncionEscapar(e.app.nombre)}</b><span>${FuncionEscapar(e.app.descripcion)}</span></a>`).join("")}</section>`;
  if (!lstVisibles.length && strHtml === "") strHtml = `<p class="vacio">Ninguna app coincide.<br><button class="enlace" data-accion="limpiar">Quitar búsqueda y filtros</button></p>`;

  FuncionCambiarHtml("lista", strHtml);
  if (strFichaId) FuncionPintarFicha();
}

/** Cambia el HTML solo si es distinto, y deja el foco del teclado donde estaba. */
function FuncionCambiarHtml(strId, strHtml) {
  const el = FuncionEl(strId);
  if (el.strUltimo === strHtml) return;
  const strFoco = el.contains(document.activeElement) ? document.activeElement.dataset.foco : "";
  el.strUltimo = strHtml;
  el.innerHTML = strHtml;
  if (strFoco) el.querySelector(`[data-foco="${CSS.escape(strFoco)}"]`)?.focus({ preventScroll: true });
}

/** Cuántas por línea para que la última no se quede casi vacía. */
function FuncionColumnas(iCuantas, iAnchoMinimo) {
  const iCaben = Math.max(1, Math.floor((FuncionEl("lista").clientWidth || 1200) / iAnchoMinimo));
  return Math.max(1, Math.ceil(iCuantas / Math.ceil(iCuantas / iCaben)) || 1);
}

/** La tecla de una app: enseña las siglas y el estado, y enciende o apaga. */
function FuncionTecla(e, dicSiglas) {
  const strId = FuncionEscapar(e.app.id), strNombre = FuncionEscapar(e.app.nombre);
  const strEstado = FuncionEstado(e), bPorParar = strPorParar === e.app.id;
  const strQueHace = bPorParar ? "Pulsa otra vez para apagar" : strEstado === "parada" ? "Encender" : strEstado === "arrancando" ? "Cancelar" : "Apagar";
  const bOcupada = setOcupadas.has(e.app.id) && !setEncendiendo.has(e.app.id);
  return `<button class="tecla ${bPorParar ? "por-parar" : ""}" role="switch" aria-checked="${strEstado === "enMarcha"}" aria-label="${strNombre}"
    title="${strQueHace}" data-accion="tecla" data-id="${strId}" data-foco="tecla-${strId}" ${bOcupada ? 'aria-disabled="true"' : ""}><span>${FuncionEscapar(dicSiglas.get(e.app.id))}</span></button>`;
}

function FuncionBotonFicha(e) { return `<button class="enlace menor" data-accion="ficha" data-id="${FuncionEscapar(e.app.id)}" data-foco="ficha-${FuncionEscapar(e.app.id)}" aria-label="Detalles de ${FuncionEscapar(e.app.nombre)}">Detalles</button>`; }

/** Texto corto del pie de una encendida. */
function FuncionPie(e) {
  if (strPorParar === e.app.id) {
    const lstUsan = FuncionLaUsan(e.app.id);
    return `<b>${lstUsan.length ? `La usa ${FuncionEscapar(FuncionLista(lstUsan))}. ` : ""}Pulsa otra vez para apagarla</b>`;
  }
  if (setOcupadas.has(e.app.id)) return "Apagando…";
  return FuncionDesde(e) || "Encendida";
}

/** Ventana grande: app encendida con página. Toda ella es el enlace para entrar. */
function FuncionLuz(e, dicSiglas, destino) {
  // «SoloLocal» es opcional: hoy la API no lo manda y todo funciona igual
  const bNoDesdeAqui = e.app.soloLocal === true && !FuncionEsteEquipo();
  const strNombre = FuncionEscapar(e.app.nombre);
  return `<article class="luz ${e === destino ? "destino" : ""}">
    <div class="luz-alto">${FuncionTecla(e, dicSiglas)}${bNoDesdeAqui ? "" : '<span class="luz-boton" aria-hidden="true">Entrar</span>'}</div>
    <h2>${bNoDesdeAqui ? strNombre : `<a class="luz-entrar" href="${FuncionEscapar(FuncionUrl(e.app.url))}" target="_blank" rel="noopener" aria-label="Entrar en ${strNombre}" data-foco="abrir-${FuncionEscapar(e.app.id)}">${strNombre}</a>`}</h2>
    <p>${FuncionEscapar(e.app.descripcion)}</p>
    <div class="luz-pie"><span>${bNoDesdeAqui && strPorParar !== e.app.id ? "Solo se abre en el PC" : FuncionPie(e)}</span>${FuncionBotonFicha(e)}</div>
  </article>`;
}

/** Ventana baja: servicio o base de datos en marcha, sin página que abrir. */
function FuncionLuzDetras(e, dicSiglas, destino) {
  return `<article class="luz detras ${e === destino ? "destino" : ""}">${FuncionTecla(e, dicSiglas)}
    <div class="cuerpo"><h2>${FuncionEscapar(e.app.nombre)}</h2><div class="luz-pie"><span>${FuncionPie(e)}</span>${FuncionBotonFicha(e)}</div></div></article>`;
}

/** Fila de una app apagada, encendiéndose o que ha fallado. */
function FuncionFila(e, dicSiglas, destino) {
  const strId = FuncionEscapar(e.app.id), strEstado = FuncionEstado(e), strFallo = dicFallos.get(e.app.id);
  let strTexto = `<p>${FuncionEscapar(e.app.descripcion)}</p>`;
  let strAcciones = "";
  if (strEstado === "arrancando") {
    // Si antes tiene que encenderse otra app, se dice cuál
    const lstAntes = (e.app.requiere || []).map(FuncionBuscarApp).filter(x => x && x.strEstado !== "enMarcha").map(x => x.app.nombre);
    strTexto = `<p>${lstAntes.length && e.strEstado === "parada" ? `Encendiendo antes ${FuncionEscapar(FuncionLista(lstAntes))}…` : setAbrirAlArrancar.has(e.app.id) ? "Encendiéndose. Se abrirá sola cuando conteste." : "Encendiéndose…"}</p>`;
    strAcciones = `<button class="enlace" data-accion="cancelar" data-id="${strId}" data-foco="entrar-${strId}">Cancelar</button>`;
  } else {
    if (strFallo) strTexto = `<p class="fallo">No se ha encendido. ${FuncionEscapar(strFallo)}</p>`;
    if (FuncionTieneWeb(e) && !(e.app.soloLocal === true && !FuncionEsteEquipo()))
      strAcciones = `<button class="enlace" data-accion="encenderYEntrar" data-id="${strId}" data-foco="entrar-${strId}">${strFallo ? "Probar otra vez" : "Encender y entrar"}</button>`;
    else strAcciones = `<button class="enlace" data-accion="encender" data-id="${strId}" data-foco="entrar-${strId}">${strFallo ? "Probar otra vez" : "Encender"}</button>`;
    if (strFallo) strAcciones += `<button class="enlace" data-accion="registro" data-id="${strId}" data-foco="registro-${strId}">Ver registro</button>`;
  }
  return `<article class="fila ${strEstado} ${e === destino ? "destino" : ""}">${FuncionTecla(e, dicSiglas)}
    <div class="cuerpo"><h3>${FuncionEscapar(e.app.nombre)}</h3>${strTexto}<div class="acciones">${strAcciones}${FuncionBotonFicha(e)}</div></div></article>`;
}

// ---------- Órdenes ----------
/** Manda arrancar / parar / abrir carpeta. Devuelve si ha ido bien. */
async function FuncionOrden(strId, strOrden) {
  setOcupadas.add(strId);
  if (strOrden === "arrancar") { setEncendiendo.add(strId); dicFallos.delete(strId); }
  if (strOrden === "parar") { dicEsperando.delete(strId); setAbrirAlArrancar.delete(strId); }
  FuncionPintar();
  let bBien = false, strMensaje = "No se ha podido mandar la orden.";
  try {
    const respuesta = await fetch(FuncionRuta(strId, strOrden), { method: "POST", headers: { "X-MisApps": "1" } });
    bBien = respuesta.ok;
    strMensaje = (await respuesta.json()).strMensaje || strMensaje;
  } catch { }
  setOcupadas.delete(strId);
  setEncendiendo.delete(strId);
  if (strOrden === "arrancar" && !bBien) FuncionApuntarFallo(strId, strMensaje);
  else if (strOrden === "arrancar") { if (dicEsperando.has(strId)) dicEsperando.set(strId, Date.now()); }
  else FuncionAviso(strMensaje, ...(strOrden === "parar" && bBien && FuncionBuscarApp(strId)?.strEstado === "enMarcha" ? ["Volver a encender", () => FuncionEncender(strId, false)] : []));
  await FuncionCargar();
  return bBien;
}

function FuncionEncender(strId, bEntrar) {
  dicEsperando.set(strId, Date.now());
  if (bEntrar) setAbrirAlArrancar.add(strId); else setAbrirAlArrancar.delete(strId);
  FuncionOrden(strId, "arrancar");
  setTimeout(FuncionCargar, 700);        // sin esperar a la respuesta: puede tardar si antes se encienden otras
}

/** Apagar pide dos pulsaciones: un toque sin querer podría cortar un trabajo a medias. */
function FuncionPulsarTecla(strId) {
  const e = FuncionBuscarApp(strId);
  if (!e || setOcupadas.has(strId) && !setEncendiendo.has(strId)) return;   // ya hay una orden en marcha
  const strEstado = FuncionEstado(e);
  if (strEstado === "parada") return FuncionEncender(strId, false);
  if (strEstado === "arrancando") return FuncionOrden(strId, "parar");
  if (strPorParar === strId) {
    if (Date.now() - dtPorParar < 350) return;                    // doble clic sin querer
    FuncionSoltarTecla();
    return FuncionOrden(strId, "parar");
  }
  clearTimeout(temporizadorParar);
  strPorParar = strId; dtPorParar = Date.now();
  temporizadorParar = setTimeout(FuncionSoltarTecla, 5000);
  FuncionPintar();
}
function FuncionSoltarTecla() { clearTimeout(temporizadorParar); if (strPorParar) { strPorParar = ""; FuncionPintar(); } }

// ---------- Buscador ----------
function FuncionVerboIntro(e) {
  const strNombre = e.app.nombre, strEstado = FuncionEstado(e);
  if (strEstado === "enlace") return `Abrir ${strNombre}`;
  if (strEstado === "enMarcha") return (FuncionTieneWeb(e) ? "Entrar en " : "Ver ") + strNombre;
  if (strEstado === "arrancando") return `Ver ${strNombre}`;
  return (FuncionTieneWeb(e) ? "Encender y entrar en " : "Encender ") + strNombre;
}
function FuncionIntro() {
  const { destino: e } = FuncionFiltrar();
  if (!e) return;
  const strEstado = FuncionEstado(e);
  if (strEstado === "enlace" || strEstado === "enMarcha" && FuncionTieneWeb(e)) FuncionAbrir(e.app.id);
  else if (strEstado === "parada") FuncionEncender(e.app.id, FuncionTieneWeb(e));
  else FuncionVerFicha(e.app.id);
}
function FuncionLimpiar() { FuncionEl("buscar").value = ""; strFiltro = "todas"; strCategoria = ""; FuncionPintar(); }

// ---------- Ficha: datos, ajustes y registro ----------
async function FuncionVerFicha(strId, bAlRegistro = false) {
  const e = FuncionBuscarApp(strId);
  if (!e) return;
  strFichaId = strId;
  FuncionEl("fichaDatos").strUltimo = null;
  FuncionPintarFicha();
  FuncionEl("fichaAjustes").hidden = !(e.app.ajustes || []).length;
  FuncionEl("ajustesLista").textContent = "Leyendo…";
  FuncionEl("registroTexto").textContent = "Leyendo…";
  FuncionEl("aviso").classList.remove("ver");
  if (!FuncionEl("ficha").open) FuncionEl("ficha").showModal();
  document.querySelector(".ficha-cuerpo").scrollTop = 0;
  if ((e.app.ajustes || []).length) FuncionLeerAjustes(strId);
  await FuncionLeerRegistro();
  if (bAlRegistro) FuncionEl("fichaRegistro").scrollIntoView({ block: "nearest" });
}

function FuncionPintarFicha() {
  const e = FuncionBuscarApp(strFichaId);
  if (!e) return;
  const a = e.app, strId = FuncionEscapar(a.id), strEstado = FuncionEstado(e), strFallo = dicFallos.get(a.id), lstUsan = FuncionLaUsan(a.id);
  FuncionEl("fichaNombre").textContent = a.nombre;
  const lstDatos = [
    ["Estado", NOMBRES_ESTADO[strEstado] + (strEstado === "enMarcha" && FuncionDesde(e) ? ", " + FuncionDesde(e).replace(/^D/, "d") : "")],
    ["Dirección", FuncionTieneWeb(e) ? FuncionUrl(a.url) : ""],
    ["Puerto", a.puerto || ""],
    ["Hecha con", a.tecnologia],
    ["Necesita", FuncionLista((a.requiere || []).map(r => { const x = FuncionBuscarApp(r); return x ? `${x.app.nombre} (${NOMBRES_ESTADO[FuncionEstado(x)].toLowerCase()})` : `${r} (no está en la lista)`; }))],
    ["La usa", FuncionLista(lstUsan)],
    ["Con Windows", a.alIniciar === true ? "Se enciende sola al iniciar" : ""],   // opcional, como SoloLocal
    ["Carpeta", e.strCarpetaCompleta ? e.strCarpetaCompleta + (e.bCarpetaExiste ? "" : " (no existe)") : ""],
  ].filter(d => d[1]);
  let strBotones = "";
  const bWeb = FuncionTieneWeb(e) && !(a.soloLocal === true && !FuncionEsteEquipo());
  if (strEstado === "enMarcha") strBotones = (bWeb ? `<a class="boton" href="${FuncionEscapar(FuncionUrl(a.url))}" target="_blank" rel="noopener" data-foco="b1">Entrar</a>` : "")
    + `<button class="boton suave" data-accion="tecla" data-id="${strId}" data-foco="b2" ${setOcupadas.has(a.id) ? 'aria-disabled="true"' : ""}>${strPorParar === a.id ? "Pulsa otra vez para apagar" : "Apagar"}</button>`;
  else if (strEstado === "arrancando") strBotones = `<button class="boton suave" data-accion="cancelar" data-id="${strId}" data-foco="b2">Cancelar</button>`;
  else strBotones = `<button class="boton" data-accion="${bWeb ? "encenderYEntrar" : "encender"}" data-id="${strId}" data-foco="b1">${bWeb ? "Encender y entrar" : "Encender"}</button>`;
  if (e.bCarpetaExiste) strBotones += `<button class="boton suave" data-accion="carpeta" data-id="${strId}" data-foco="b3">${FuncionEsteEquipo() ? "Abrir carpeta" : "Abrir carpeta en el PC"}</button>`;
  FuncionCambiarHtml("fichaDatos", `<p>${FuncionEscapar(a.descripcion)}</p>
    ${strFallo ? `<p class="fallo">No se ha encendido. ${FuncionEscapar(strFallo)}</p>` : ""}
    <div class="ficha-botones">${strBotones}</div>
    <dl>${lstDatos.map(([t, v]) => `<dt>${t}</dt><dd>${FuncionEscapar(v)}</dd>`).join("")}</dl>`);
}

/** Últimas líneas del registro de la app. */
async function FuncionLeerRegistro() {
  const strId = strFichaId, pre = FuncionEl("registroTexto");
  let strTexto;
  try {
    const respuesta = await fetch(FuncionRuta(strId, "log"), { cache: "no-store" });
    if (!respuesta.ok) throw new Error();
    strTexto = await respuesta.text() || "El registro está vacío.";
  } catch { strTexto = "No se ha podido leer el registro."; }
  if (strId !== strFichaId) return;                               // ya se está viendo otra
  pre.textContent = strTexto;
  pre.scrollTop = pre.scrollHeight;
}

/** Lee el estado real de cada ajuste. */
async function FuncionLeerAjustes(strId) {
  let strHtml;
  try {
    const respuesta = await fetch(FuncionRuta(strId, "ajustes"), { cache: "no-store" });
    if (!respuesta.ok) throw new Error();
    strHtml = (await respuesta.json()).map(x => `<div class="ajuste">
      <div><b>${FuncionEscapar(x.ajuste.nombre)}</b><small>${FuncionEscapar(x.ajuste.descripcion)}${x.ajuste.admin ? " Windows pedirá permiso de administrador en el PC." : ""}</small></div>
      <button class="tecla" role="switch" aria-checked="${!!x.bActivo}" aria-label="${FuncionEscapar(x.ajuste.nombre)}" data-accion="ajuste"
        data-id="${FuncionEscapar(strId)}" data-ajuste="${FuncionEscapar(x.ajuste.id)}"><span>${x.bActivo ? "Sí" : "No"}</span></button></div>`).join("");
  } catch { strHtml = "<p>No se han podido leer los ajustes.</p>"; }
  if (strId === strFichaId) FuncionEl("ajustesLista").innerHTML = strHtml;
}

/** Cambia un ajuste (puede salir la ventana de administrador de Windows) y relee el estado real. */
async function FuncionCambiarAjuste(boton) {
  const { id: strId, ajuste: strAjuste } = boton.dataset;
  const strOrden = boton.getAttribute("aria-checked") === "true" ? "desactivar" : "activar";
  boton.disabled = true;
  try {
    const respuesta = await fetch(FuncionRuta(strId, `ajustes/${encodeURIComponent(strAjuste)}/${strOrden}`), { method: "POST", headers: { "X-MisApps": "1" } });
    FuncionAviso((await respuesta.json()).strMensaje);
  } catch { FuncionAviso("No se ha podido cambiar el ajuste."); }
  await FuncionLeerAjustes(strId);
  if (strId === strFichaId) document.querySelector(`[data-ajuste="${CSS.escape(strAjuste)}"]`)?.focus();
}

// ---------- Aviso ----------
/** Mensaje corto abajo, con un botón si hace falta. */
function FuncionAviso(strTexto, strBoton = "", FuncionBoton = null, iTiempo = 0) {
  const aviso = FuncionEl("aviso"), boton = FuncionEl("avisoBoton");
  // Un diálogo abierto tapa lo de fuera: el aviso se mete dentro mientras lo esté
  (FuncionEl("ficha").open ? FuncionEl("ficha") : document.body).append(aviso);
  FuncionEl("avisoTexto").textContent = strTexto;
  boton.hidden = !strBoton; boton.textContent = strBoton;
  boton.onclick = () => { aviso.classList.remove("ver"); FuncionBoton?.(); };
  aviso.classList.add("ver");
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => aviso.classList.remove("ver"), iTiempo || (strBoton ? 9000 : 4000));
}

// ---------- Eventos ----------
document.addEventListener("click", ev => {
  const boton = ev.target.closest("[data-accion]");
  if (strPorParar && !(boton?.dataset.accion === "tecla" && boton.dataset.id === strPorParar)) FuncionSoltarTecla();
  if (!boton) return;
  const { accion: strAccion, id: strId, valor: strValor } = boton.dataset;
  switch (strAccion) {
    case "tecla": FuncionPulsarTecla(strId); break;
    case "encender": FuncionEncender(strId, false); break;
    case "encenderYEntrar": FuncionEncender(strId, true); break;
    case "cancelar": FuncionOrden(strId, "parar"); break;
    case "carpeta": FuncionOrden(strId, "carpeta"); break;
    case "ficha": FuncionVerFicha(strId); break;
    case "registro": FuncionVerFicha(strId, true); break;
    case "recargarRegistro": FuncionLeerRegistro(); break;
    case "ajuste": FuncionCambiarAjuste(boton); break;
    case "cerrar": FuncionEl("ficha").close(); break;
    case "filtro": strFiltro = strFiltro === strValor ? "todas" : strValor; FuncionPintar(); break;
    case "categoria": strCategoria = strCategoria === strValor ? "" : strValor; FuncionPintar(); break;
    case "limpiar": FuncionLimpiar(); FuncionEl("buscar").focus(); break;
    case "reintentar": FuncionCargar(); break;
  }
});

// Se puede escribir directamente, sin pinchar antes en el buscador
document.addEventListener("keydown", ev => {
  if (FuncionEl("ficha").open || ev.isComposing) return;
  const buscador = FuncionEl("buscar"), bEnBuscador = document.activeElement === buscador;
  if (ev.key === "Escape") {
    if (strPorParar) FuncionSoltarTecla();
    else { FuncionLimpiar(); if (bEnBuscador) buscador.blur(); }
  }
  else if (ev.key === "Enter" && bEnBuscador) { ev.preventDefault(); if (!ev.repeat) FuncionIntro(); }
  else if (!bEnBuscador && ev.key.length === 1 && ev.key !== " " && !ev.ctrlKey && !ev.metaKey && !ev.altKey) buscador.focus();
});
FuncionEl("buscar").addEventListener("input", FuncionPintar);
FuncionEl("ficha").addEventListener("close", () => { strFichaId = ""; document.body.append(FuncionEl("aviso")); });
FuncionEl("ficha").addEventListener("click", ev => { if (ev.target === FuncionEl("ficha")) FuncionEl("ficha").close(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) FuncionCargar(); });
addEventListener("resize", FuncionPintar);

FuncionCargar();
