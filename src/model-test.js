const byId = (id) => document.getElementById(id);
const reasons = {
  no_grasp: "Object was not grasped",
  not_lifted: "Object did not reach the required lift height",
  unstable_hold: "Grasp was not held long enough",
};

function addTrial(result) {
  const row = byId("test-results-body").insertRow(0);
  for (const value of [
    result.policy_label,
    result.width_mm + " mm",
    String(result.seed),
    result.success ? "Success" : "Failure · " + reasons[result.reason],
    result.max_clearance_cm.toFixed(2) + " cm",
    result.hold_seconds.toFixed(2) + " s",
  ]) {
    row.insertCell().textContent = value;
  }
  row.cells[3].classList.add(result.success ? "trial-success" : "trial-failure");
  byId("test-results").hidden = false;
}

export async function initModelTest({ widths, appRoot, showRollout }) {
  const model = byId("model-select");
  const width = byId("test-width");
  const seed = byId("test-seed");
  const run = byId("run-model");
  const status = byId("test-status");
  const connection = byId("model-connection");
  for (const condition of widths) {
    width.add(new Option(condition.width_mm + " mm", condition.width_mm));
  }
  let capability;
  if (!window.GRASP_DATA) {
    try {
      const response = await fetch(new URL("api/health", appRoot));
      if (response.ok) capability = await response.json();
    } catch {
      // The static viewer remains usable when the simulator is unavailable.
    }
  }
  if (capability?.simulator !== "ManiSkill") {
    connection.textContent = "Simulator unavailable";
    model.options[0].textContent = "Simulator unavailable";
    status.textContent = "Watch the 3D replays below. Live testing requires a running ManiSkill simulator with trained model weights.";
    byId("model-setup").hidden = false;
    return;
  }
  if (!capability.policies?.length) {
    connection.textContent = "ManiSkill connected";
    model.options[0].textContent = "No trained models available";
    status.textContent = "Register trained model weights on the simulator to enable grasp testing.";
    byId("model-setup").hidden = false;
    return;
  }

  connection.textContent = "ManiSkill connected";
  model.replaceChildren(...capability.policies.map((entry) => new Option(entry.label, entry.id)));
  model.disabled = width.disabled = seed.disabled = run.disabled = false;
  status.textContent = "Select a model and object width to run a grasp in ManiSkill.";
  byId("policy-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (run.disabled) return;
    const caseSeed = seed.value === "" ? Math.floor(Math.random() * 2 ** 31) : seed.valueAsNumber;
    const caseWidth = Number(width.value);
    const modelName = model.selectedOptions[0].textContent;
    model.disabled = width.disabled = seed.disabled = run.disabled = true;
    status.textContent = "ManiSkill is running " + modelName + " · " + caseWidth + " mm · Seed " + caseSeed;
    status.removeAttribute("data-outcome");
    try {
      const response = await fetch(new URL("api/policy-rollout", appRoot), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy: model.value, width: caseWidth, seed: caseSeed }),
      });
      if (!response.ok) throw new Error("Policy rollout HTTP " + response.status);
      const result = await response.json();
      const outcome = result.success ? "Grasp succeeded" : "Grasp failed · " + reasons[result.reason];
      status.textContent = outcome + " · " + result.width_mm + " mm · Seed " + result.seed;
      status.dataset.outcome = result.success ? "success" : "failure";
      addTrial(result);
      showRollout(result);
    } catch (error) {
      status.textContent = "Model evaluation failed. Check the simulator logs.";
      console.error(error);
    } finally {
      model.disabled = width.disabled = seed.disabled = run.disabled = false;
    }
  });
}
