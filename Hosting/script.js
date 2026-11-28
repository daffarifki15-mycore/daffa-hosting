const allowedFiles = new Set(["index.html", "style.css", "script.js"]);
const maxFileSize = 2 * 1024 * 1024;
const selectedFiles = new Map();

const form = document.querySelector("#upload-form");
const fileInput = document.querySelector("#file-input");
const folderInput = document.querySelector("#folder-input");
const fileList = document.querySelector("#file-list");
const uploadMessage = document.querySelector("#upload-message");
const submitButton = document.querySelector("#submit-button");
const sitesList = document.querySelector("#sites-list");
const siteCount = document.querySelector("#site-count");
const sitesMessage = document.querySelector("#sites-message");

function showMessage(message, isError) {
    uploadMessage.textContent = message;
    uploadMessage.classList.toggle("is-error", Boolean(isError));
}

function updateFileList() {
    fileList.replaceChildren();

    if (selectedFiles.size === 0) {
        const emptyItem = document.createElement("li");
        emptyItem.className = "empty-files";
        emptyItem.textContent = "Belum ada file yang dipilih";
        fileList.append(emptyItem);
        return;
    }

    for (const file of selectedFiles.values()) {
        const item = document.createElement("li");
        item.textContent = file.name;
        fileList.append(item);
    }
}

function addSelectedFiles(fileCollection) {
    selectedFiles.clear();
    showMessage("", false);

    for (const file of fileCollection) {
        const filename = file.name.toLowerCase();
        if (!allowedFiles.has(filename)) continue;
        if (selectedFiles.has(filename)) {
            showMessage(`Ada lebih dari satu file ${filename}. Pilih satu saja.`, true);
            selectedFiles.clear();
            break;
        }
        selectedFiles.set(filename, file);
    }

    updateFileList();
}

fileInput.addEventListener("change", () => addSelectedFiles(fileInput.files));
folderInput.addEventListener("change", () => addSelectedFiles(folderInput.files));

async function loadSites() {
    const response = await fetch("/api/sites");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Daftar website gagal dimuat.");

    sitesList.replaceChildren();
    siteCount.textContent = `${result.sites.length} website`;

    if (result.sites.length === 0) {
        const empty = document.createElement("p");
        empty.className = "sites-empty";
        empty.textContent = "Belum ada website. Website yang kamu deploy akan muncul di sini.";
        sitesList.append(empty);
        return;
    }

    for (const site of result.sites) {
        const card = document.createElement("article");
        card.className = "site-card";

        const info = document.createElement("div");
        info.className = "site-info";
        const name = document.createElement("p");
        name.className = "site-name";
        name.textContent = site.name;
        const path = document.createElement("p");
        path.className = "site-path";
        path.textContent = `/sites/${site.name}/`;
        info.append(name, path);

        const open = document.createElement("a");
        open.className = "site-open";
        open.href = site.url;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = "Buka website ↗";

        const actions = document.createElement("div");
        actions.className = "site-actions";
        const remove = document.createElement("button");
        remove.className = "site-delete";
        remove.type = "button";
        remove.textContent = "Hapus";
        remove.setAttribute("aria-label", `Hapus website ${site.name}`);
        remove.addEventListener("click", async () => {
            const confirmed = window.confirm(
                `Hapus website "${site.name}" beserta semua filenya secara permanen?`
            );
            if (!confirmed) return;

            remove.disabled = true;
            sitesMessage.textContent = "";
            try {
                const response = await fetch(`/api/sites/${encodeURIComponent(site.name)}`, {
                    method: "DELETE"
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || "Website gagal dihapus.");

                await loadSites();
                sitesMessage.textContent = `Website "${site.name}" berhasil dihapus.`;
            } catch (error) {
                sitesMessage.textContent = error.message || "Terjadi kesalahan saat menghapus website.";
                remove.disabled = false;
            }
        });
        actions.append(open, remove);
        card.append(info, actions);
        sitesList.append(card);
    }
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    showMessage("", false);

    const indexFile = selectedFiles.get("index.html");
    if (!indexFile) {
        showMessage("File index.html wajib dipilih sebelum deploy.", true);
        return;
    }

    const files = Object.fromEntries(
        await Promise.all(
            [...selectedFiles.entries()].map(async ([name, file]) => [name, await file.text()])
        )
    );

    submitButton.disabled = true;
    submitButton.querySelector("span").textContent = "Sedang deploy...";

    try {
        const response = await fetch("/api/sites", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                name: document.querySelector("#site-name").value,
                files
            })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Website gagal di-deploy.");

        showMessage(`Berhasil! Website kamu sudah online di /sites/${result.name}/`, false);
        form.reset();
        selectedFiles.clear();
        updateFileList();
        await loadSites();
    } catch (error) {
        showMessage(error.message || "Terjadi kesalahan saat deploy website.", true);
    } finally {
        submitButton.disabled = false;
        submitButton.querySelector("span").textContent = "Deploy website";
    }
});

loadSites().catch((error) => {
    siteCount.textContent = "Gagal memuat";
    sitesList.replaceChildren();
    const message = document.createElement("p");
    message.className = "sites-empty";
    message.textContent = error.message || "Daftar website gagal dimuat.";
    sitesList.append(message);
});
