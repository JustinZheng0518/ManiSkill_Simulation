import "./style.css";
import { createViewer } from "./scene.js";
import { initModelTest } from "./model-test.js";

const byId = (id) => document.getElementById(id);
const seek = byId("seek");
const play = byId("play");
const speed = byId("speed");
const phase = byId("phase");
const panel = byId("replay");
const outsidePanel = document.querySelectorAll(".topbar, main > :not(#replay)");
const presentButton = byId("present");
const exitButton = byId("exit-presentation");
const closeUpButton = byId("close-up");
const appRoot = new URL(import.meta.env.BASE_URL, document.baseURI);
const phases = { control: "Model in control", approach: "Approaching object", align: "Aligning gripper", grasp: "Closing gripper", lift: "Lifting object", hold: "Holding steady" };
const percent = (value) => (value * 100).toFixed(1) + "%";

let viewer;
let pendingModelRollout;
let widths = [];
let activeIndex = 0;
let replay;
let progress = 0;
let playing = false;
let previousTime;
let selection = 0;
let presenting = false;
let cycleAt = null;
let nativeFullscreen = false;

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(response.status + " " + url);
  return response.json();
}

function getData(name) {
  return window.GRASP_DATA?.[name] ?? fetchJson(new URL("data/" + name, appRoot));
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function setPlaying(flag) {
  playing = flag;
  play.textContent = flag ? "❚❚" : "▶";
  play.setAttribute("aria-label", flag ? "Pause replay" : "Play replay");
}

function paint() {
  if (!replay) return;
  const index = Math.floor(progress);
  const last = replay.frames.length - 1;
  const frame = replay.frames[index];
  viewer.frame(frame, replay.frames[Math.min(index + 1, last)], progress - index);
  seek.value = progress;
  byId("elapsed").textContent = (progress * replay.step_seconds).toFixed(2) + " s";
  const complete = index === last;
  phase.dataset.outcome = complete ? (replay.success ? "success" : "failure") : "";
  phase.textContent = complete
    ? (replay.success ? "Grasp succeeded" : "Grasp failed")
    : (frame.hold ? phases.hold : phases[frame.phase]);
}

function animate(now) {
  if (playing && replay) {
    const delta = previousTime === undefined ? 0 : Math.min((now - previousTime) / 1000, .1);
    const last = replay.frames.length - 1;
    progress = Math.min(last, progress + delta * Number(speed.value) / replay.step_seconds);
    paint();
    if (progress >= last) {
      setPlaying(false);
      if (presenting && !replay.policy) cycleAt = now + 1550;
    }
  } else if (cycleAt !== null && now >= cycleAt) {
    cycleAt = null;
    loadReplay((activeIndex + 1) % widths.length, { autoplay: true });
  }
  previousTime = now;
  requestAnimationFrame(animate);
}

function showError(message, error) {
  byId("error").textContent = message;
  byId("error").hidden = false;
  console.error(error);
}

function showReplayStatus() {
  const width = widths[activeIndex].width_mm;
  byId("stage-width").textContent = width + " mm";
  byId("stage-seed").textContent = "Seed " + replay.seed + " / " + (replay.policy_label ?? "Scripted demo");
  byId("source-label").textContent = replay.policy ? "Trained model · current run" : "ManiSkill · recorded scripted demo";
  for (const button of byId("sizes").children) {
    button.setAttribute("aria-pressed", button.dataset.width === String(width));
  }
  for (const row of byId("results-body").rows) {
    row.classList.toggle("selected", row.dataset.width === String(width));
  }
}

function applyReplay(result, index, autoplay) {
  replay = result;
  activeIndex = index;
  progress = 0;
  seek.max = result.frames.length - 1;
  seek.step = ".01";
  viewer.setWidth(widths[index].width_mm);
  showReplayStatus();
  byId("duration").textContent = ((result.frames.length - 1) * result.step_seconds).toFixed(2) + " s";
  byId("error").hidden = true;
  play.disabled = seek.disabled = presentButton.disabled = false;
  paint();
  setPlaying(autoplay);
}

async function loadReplay(index, { autoplay = false } = {}) {
  const request = ++selection;
  cycleAt = null;
  setPlaying(false);
  play.disabled = seek.disabled = presentButton.disabled = true;
  byId("error").hidden = true;
  byId("stage-width").textContent = widths[index].width_mm + " mm";
  byId("stage-seed").textContent = "Loading trajectory";
  try {
    const result = await getData(widths[index].replay);
    if (request === selection) applyReplay(result, index, autoplay);
  } catch (error) {
    if (request !== selection) return;
    if (replay) {
      showReplayStatus();
      play.disabled = seek.disabled = presentButton.disabled = false;
    }
    showError("Could not load the trajectory. Try again or select another width.", error);
  }
}

function showModelRollout(result) {
  if (!viewer) {
    pendingModelRollout = result;
    return;
  }
  const index = widths.findIndex((condition) => condition.width_mm === result.width_mm);
  if (index < 0) return;
  selection += 1;
  cycleAt = null;
  applyReplay(result, index, true);
}

function setCamera(closeUp) {
  viewer.setCamera(closeUp);
  closeUpButton.setAttribute("aria-pressed", closeUp);
}

function endPresentation() {
  if (!presenting) return;
  presenting = false;
  nativeFullscreen = false;
  cycleAt = null;
  setPlaying(false);
  panel.classList.remove("presentation");
  document.body.classList.remove("presenting");
  exitButton.hidden = true;
  outsidePanel.forEach((element) => { element.inert = false; });
  if (document.fullscreenElement === panel) document.exitFullscreen().catch(() => {});
  presentButton.focus();
}

function startPresentation(requestFullscreen) {
  if (!replay || presenting) return;
  presenting = true;
  panel.classList.add("presentation");
  document.body.classList.add("presenting");
  exitButton.hidden = false;
  outsidePanel.forEach((element) => { element.inert = true; });
  setCamera(false);
  progress = 0;
  paint();
  setPlaying(true);
  if (requestFullscreen && panel.requestFullscreen) {
    panel.requestFullscreen().then(() => {
      if (presenting) nativeFullscreen = document.fullscreenElement === panel;
      else if (document.fullscreenElement === panel) document.exitFullscreen().catch(() => {});
    }).catch(() => {});
  }
  exitButton.focus();
}

function resultCell(result) {
  const cell = document.createElement("td");
  if (result == null) {
    cell.append(node("span", "pending", "Pending"));
    return cell;
  }
  cell.append(node("span", "rate", percent(result.successes / result.n)),
    node("small", "table-meta", result.successes + " / " + result.n + " · [" +
      percent(result.ci[0]) + ", " + percent(result.ci[1]) + "]"));
  return cell;
}

function renderReport(report) {
  let successes = 0;
  let total = 0;
  for (const condition of report.widths) {
    const row = document.createElement("tr");
    row.dataset.width = condition.width_mm;
    const width = node("th", "", condition.width_mm + " mm");
    width.scope = "row";
    row.append(width, ...report.groups.map((group) => resultCell(condition.results[group.id])));
    const { script, public: baseline, augmented } = condition.results;
    const delta = baseline && augmented
      ? ((augmented.successes / augmented.n - baseline.successes / baseline.n) * 100).toFixed(1) + " pp"
      : "—";
    row.append(node("td", "pending", delta));
    byId("results-body").append(row);
    successes += script.successes;
    total += script.n;
  }

  const stats = [
    ["Object Widths Tested", String(report.widths.length)],
    ["Scripted Trials", String(total)],
    ["Scripted Grasp Success Rate", percent(successes / total)],
  ];
  if (report.widths.every(({ results }) => results.public && results.augmented)) {
    byId("comparison-status").textContent = "Differences are shown in percentage points (pp).";
  }
  for (const [label, number] of stats) {
    const stat = node("div", "stat");
    stat.append(node("div", "", label), node("strong", "", number));
    byId("stats").append(stat);
  }
  byId("protocol-success").textContent = "Lift the object at least " + report.lift_m * 100 +
    " cm above the table and maintain the grasp for at least " + report.hold_s.toFixed(2) + " s within " + report.horizon + " control steps.";
  byId("protocol-seeds").textContent = "All widths use the same " + report.trials_per_width +
    " scene seeds (" + report.seed_start + "–" + (report.seed_start + report.trials_per_width - 1) +
    "). Starting positions and orientations are randomized. The object weighs " + report.mass_kg * 1000 + " g.";
}

async function initialize() {
  try {
    const report = await getData("report.json");
    renderReport(report);
    widths = report.widths;
    initModelTest({ widths, appRoot, showRollout: showModelRollout });
    viewer = await createViewer(byId("viewport"), report.links);
    widths.forEach((condition, index) => {
      const button = node("button", "size", condition.width_mm + " mm");
      button.type = "button";
      button.dataset.width = condition.width_mm;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => loadReplay(index, { autoplay: presenting }));
      byId("sizes").append(button);
    });
    byId("reset-view").addEventListener("click", () => setCamera(false));
    closeUpButton.addEventListener("click", () => setCamera(closeUpButton.getAttribute("aria-pressed") !== "true"));
    closeUpButton.disabled = byId("reset-view").disabled = false;
    if (pendingModelRollout) {
      showModelRollout(pendingModelRollout);
      pendingModelRollout = undefined;
    } else {
      await loadReplay(Math.max(0, widths.findIndex((condition) => condition.width_mm === 48)));
    }
    if (new URLSearchParams(location.search).get("present") === "1") startPresentation(false);
    requestAnimationFrame(animate);
  } catch (error) {
    showError("Could not load the 3D viewer. Check that your browser supports WebGL 2 and allows local resources to load.", error);
  }
}

play.addEventListener("click", () => {
  if (!replay) return;
  cycleAt = null;
  if (!playing && progress >= replay.frames.length - 1) progress = 0;
  setPlaying(!playing);
  paint();
});
seek.addEventListener("input", () => {
  cycleAt = null;
  setPlaying(false);
  progress = Number(seek.value);
  paint();
});
presentButton.addEventListener("click", () => startPresentation(true));
exitButton.addEventListener("click", endPresentation);
document.addEventListener("fullscreenchange", () => {
  if (nativeFullscreen && document.fullscreenElement !== panel) endPresentation();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && presenting) endPresentation();
});
initialize();
