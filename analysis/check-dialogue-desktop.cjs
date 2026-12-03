// Run with the development Electron binary after Build-Windows.ps1. --with-agent uses two fictional lines.
const {app, BrowserWindow} = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {setTimeout: delay} = require("node:timers/promises");

const root = path.join(__dirname, "../dist/windows-electron/win-unpacked/resources/studio");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "miluodrama-dialogue-smoke-"));
app.setPath("userData", path.join(data, "profile"));

async function check() {
  const backend = spawn(path.join(root, "python/python.exe"), ["-B", "-u", "-c", [
    "import sys,server", "from pathlib import Path", "server.DATA=Path(sys.argv[1]).resolve()",
    "http=server.create_server(0)", "print(http.server_port,flush=True)", "http.serve_forever()",
  ].join("\n"), data], {cwd: path.join(root, "backend"), windowsHide: true,
    env: {...process.env, MILUODRAMA_AGENT_NODE: process.execPath}, stdio: ["ignore","pipe","ignore"]});
  try {
    const [chunk] = await once(backend.stdout, "data");
    const port = Number(chunk.toString().trim());
    assert(Number.isInteger(port) && port > 0);
    const window = new BrowserWindow({show: false, width: 1150, height: 790});
    await window.loadURL("http://127.0.0.1:" + port);
    const evaluate = code => window.webContents.executeJavaScript(code, true);
    async function until(code, duration = 10000) {
      const start = Date.now();
      while (!(await evaluate(code))) {
        if (Date.now() - start > duration) {
          const status = await evaluate('["#analysis-status", "#agent-status", "#notice"].map(id => document.querySelector(id)?.textContent).filter(Boolean).join(" | ")');
          throw new Error("Timed out: " + code + " (" + status + ")");
        }
        await delay(100);
      }
    }
    const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
    const input = (selector, value) => evaluate('(() => { const e=document.querySelector(' + JSON.stringify(selector) +
      '); e.value=' + JSON.stringify(value) + '; e.dispatchEvent(new Event("input",{bubbles:true})); })()');
    await until('document.querySelector("#projects").value && document.querySelector("#chapter-meta").textContent');
    await click("#nav-settings");
    await until('!document.querySelector("#agent-fields").disabled');
    await evaluate('document.querySelector("#settings-agent").value="workbuddy"; document.querySelector("#settings-agent").dispatchEvent(new Event("change"))');
    assert(await evaluate('!document.querySelector("#workbuddy-login").hidden'));
    await evaluate('document.querySelector("#agent-auth").value="key"; document.querySelector("#agent-auth").dispatchEvent(new Event("change"))');
    assert(await evaluate('!document.querySelector("#agent-key-field").hidden'));
    await click("#test-agent");
    await until('!document.querySelector("#agent-fields").disabled');
    assert((await evaluate('document.querySelector("#agent-status").textContent')).includes("API Key"));
    assert((await evaluate('document.querySelector("#active-agent").textContent')).includes("Codex"));
    await evaluate('document.querySelector("#settings-agent").value="deepseek"; document.querySelector("#settings-agent").dispatchEvent(new Event("change"))');
    assert(await evaluate('document.querySelector("#agent-auth").value === "key" && document.querySelector("#agent-auth").options[0].disabled'));
    assert(await evaluate('!document.querySelector("#agent-key-field").hidden && !document.querySelector("#deepseek-keys").hidden && document.querySelector("#workbuddy-login").hidden'));
    await click("#test-agent");
    await until('!document.querySelector("#agent-fields").disabled');
    assert((await evaluate('document.querySelector("#agent-status").textContent')).includes("API Key"));
    await evaluate('document.querySelector("#settings-agent").value="codex"; document.querySelector("#settings-agent").dispatchEvent(new Event("change"))');
    if (process.argv.includes("--with-agent")) {
      await click("#test-agent");
      await until('!document.querySelector("#agent-fields").disabled', 175000);
      assert(await evaluate('document.querySelector("#agent-status").classList.contains("verified")'),
        await evaluate('document.querySelector("#agent-status").textContent'));
      assert.equal(JSON.parse(fs.readFileSync(path.join(data,"agent-connections.json"),"utf8")).active,"codex");
      console.log("Settings connected to the local Codex SDK using a real sample line.");
    }
    await click("#close-settings");
    await click("#new-project");
    await input("#name-input", "Script QA");
    await click("#save-name");
    await until('document.querySelector("#projects").selectedOptions[0]?.text === "Script QA"');
    await click("#rename-project");
    await input("#name-input", "Dialogue QA");
    await click("#save-name");
    await until('document.querySelector("#projects").selectedOptions[0]?.text === "Dialogue QA"');
    await click("#open-import");
    assert.equal(await evaluate('document.querySelector("#import-dialog select#settings-agent, #import-dialog select#dialogue-agent")'), null);
    assert((await evaluate('document.querySelector("#dialogue-agent").textContent')).includes("Codex"));
    await input("#import-text", "甲：等等，我在这里。\n小江：好，我听见了。");
    await click("#do-import");
    await until('document.querySelectorAll(".line").length === 2');
    await evaluate('document.querySelector(".line textarea").setSelectionRange(0,2)');
    await click(".line .line-action");
    await input("#tag-label", "低声");
    await click('#tag-dialog button[type="submit"]');
    await until('document.querySelector(".line mark")?.textContent === "等等"');
    assert.equal(await evaluate('document.querySelector(".line textarea").value'), "等等，我在这里。");
    await evaluate('document.querySelector(".line textarea").setSelectionRange(1,1)');
    await click(".line .line-action");
    assert.equal(await evaluate('document.querySelector("#tag-label").value'), "低声");
    await input("#tag-label", "焦急");
    await click('#tag-dialog button[type="submit"]');
    await until('document.querySelector(".line mark")?.title === "焦急"');
    await evaluate("save()");
    const reloaded = once(window.webContents, "did-finish-load");
    window.reload();
    await reloaded;
    await until('document.querySelector(".line mark")?.title === "焦急"');
    await click("#nav-script");
    await click(".line .line-action:nth-child(2)");
    await input("#import-text", "等等，我马上来。");
    await click("#do-import");
    await until('document.querySelector(".line textarea").value === "等等，我马上来。"');
    await click("#script-import");
    await evaluate(`(() => {
      const input = document.querySelector("#script-file");
      const transfer = new DataTransfer();
      transfer.items.add(new File(["S0: File dialogue."], "scene.md", {type: "text/markdown"}));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change"));
    })()`);
    await until('document.querySelector("#import-text").value === "S0: File dialogue."');
    await click("#do-import");
    await until('document.querySelectorAll(".line").length === 3');
    console.log("Project actions, direct paste/file import, manual line edits, cue editing and reload passed.");
    if (process.argv.includes("--with-agent")) {
      await click("#script-import");
      await input("#import-text", "INT. HALL - NIGHT\nMira: Wait for me!\nJon: I am here.");
      await click("#analyze-dialogue");
      await until('!document.querySelector("#analyze-dialogue").disabled', 175000);
      assert.equal(await evaluate('document.querySelectorAll(".proposal-line").length'), 2,
        await evaluate('document.querySelector("#analysis-status").textContent'));
      assert.equal(await evaluate('document.querySelectorAll(".line").length'), 3);
      await click("#do-import");
      await until('document.querySelectorAll(".line").length === 5');
      console.log("Real Codex script analysis, review and import passed.");
      await click(".line:nth-child(4) .line-action:nth-child(2)");
      await input("#revision-note", "Make this request polite in English.");
      await click("#analyze-dialogue");
      await until('!document.querySelector("#analyze-dialogue").disabled', 175000);
      assert.equal(await evaluate('document.querySelectorAll(".proposal-line").length'), 1,
        await evaluate('document.querySelector("#analysis-status").textContent'));
      const revised = await evaluate('document.querySelector(".proposal-line span").textContent');
      await click("#do-import");
      await until('!document.querySelector("#import-dialog").open');
      assert.equal(await evaluate('document.querySelector(".line:nth-child(4) textarea").value'), revised);
    }
    await window.setContentSize(390, 750);
    await delay(250);
    assert(await evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth"));
    console.log("Passed hidden-window checks for projects, direct import, colored cues, editing, persistence and narrow layout." +
      (process.argv.includes("--with-agent") ? " Real Codex preview and import passed." : ""));
    window.destroy();
  } finally {
    backend.kill();
  }
}
app.whenReady().then(check).then(() => app.exit(0), error => { console.error(error.message); app.exit(1); });
