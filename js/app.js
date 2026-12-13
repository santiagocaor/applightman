// app.js
import * as store from './store.js';
import * as ui from './ui.js';
import * as charts from './charts.js';
import * as api from './api.js';
import * as points from './points.js';
import * as plan from './plan.js';
import * as inventory from './inventory.js';
import * as unlocated from './unlocated.js';
import { initAccordion, initStatsBlocks } from './accordion.js';
import { generateUUID, debounce, localDateString, parsePrice, docNumberWarnings, findPossibleDuplicates, describeRecordLine, normalizeZone, normalizePointNumber, pointCode, pointAfterReferenceChange } from './utils.js';

const ThemeManager = {
    init() {
        const savedTheme = localStorage.getItem('lightman_theme');
        const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        
        const activeTheme = savedTheme || (systemPrefersDark ? 'dark' : 'light');
        document.documentElement.setAttribute('data-theme', activeTheme);
        this.updateIcon(activeTheme === 'dark');
        
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
            if (!localStorage.getItem('lightman_theme')) {
                const newSystemTheme = e.matches ? 'dark' : 'light';
                document.documentElement.setAttribute('data-theme', newSystemTheme);
                this.updateIcon(e.matches);
            }
        });
        
        const themeButton = document.getElementById('theme-btn');
        if (themeButton) {
            themeButton.addEventListener('click', () => {
                const currentTheme = document.documentElement.getAttribute('data-theme');
                const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
                
                document.documentElement.setAttribute('data-theme', newTheme);
                localStorage.setItem('lightman_theme', newTheme);
                this.updateIcon(newTheme === 'dark');
                
                setTimeout(() => {
                    charts.updateDashboard();
                }, 0);
            });
        }
    },
    
    updateIcon(isDark) {
        const themeButton = document.getElementById('theme-btn');
        if (themeButton) themeButton.setAttribute('aria-pressed', String(isDark));

        const themeToggle = document.getElementById('theme-toggle');
        if (!themeToggle) return;

        if (isDark) {
            themeToggle.style.color = '#fbbf24';
            themeToggle.style.filter = 'drop-shadow(0 0 10px rgba(251, 191, 36, 0.95))';
            themeToggle.className = 'material-symbols-rounded';
            themeToggle.textContent = 'lightbulb';
        } else {
            themeToggle.style.color = '';
            themeToggle.style.filter = '';
            themeToggle.className = 'material-symbols-rounded';
            themeToggle.textContent = 'lightbulb';
        }
    }
};

document.addEventListener('DOMContentLoaded', () => {
    ThemeManager.init();
    if (typeof ChartDataLabels !== 'undefined') {
        Chart.register(ChartDataLabels);
    }
    
    if (ui.elements.dateInput) {
        ui.elements.dateInput.value = localDateString();
        ui.updateDateDisplay();
    }

    // Los controles se conectan primero: un dato inesperado no debe dejar la app sin respuesta
    setupEventListeners();
    // Cada cambio de nota se envía a la hoja; varios cambios seguidos salen en un solo envío
    store.onNotesChanged(debounce(() => api.syncNotes(), 400));
    store.onPointsChanged(debounce(() => api.syncPoints(), 400));
    initAccordion();
    initStatsBlocks();
    points.initPoints();
    plan.initPlan();
    inventory.initInventory();
    unlocated.initUnlocated();
    window.addEventListener('online', () => {
        ui.updateSyncBadge();
        api.resumeCloudSync();
    });
    window.addEventListener('offline', () => ui.updateSyncBadge());

    try {
        loadInitialData();
    } catch (error) {
        console.error("Startup Error:", error);
        ui.showToast("Certaines données n'ont pas pu être affichées.", "error");
    }
});

function loadInitialData() {
    ui.updateSyncBadge();
    ui.renderNotes();

    if (!store.apiUrl) {
        store.setAppOptions(store.mockOptions);
        store.loadLocalRecords();
        ui.populateAllSelects();
        api.refreshViews();
        return;
    }

    if (ui.elements.configInput) ui.elements.configInput.value = store.apiUrl;
    if (ui.elements.configTokenInput) ui.elements.configTokenInput.value = store.apiToken;
    ui.setConnectionStatus("Configuré. Connexion...", true);

    const hasCachedData = store.loadCachedData();
    if (hasCachedData) {
        ui.populateAllSelects();
        api.refreshViews();
    }
    startCloudSync(hasCachedData);
}

// Lo pendiente de una sesión anterior se envía al abrir la app, antes de pedir los datos
function startCloudSync(hasCachedData) {
    api.resumeCloudSync(!hasCachedData);
}

function createRipple(event) {
    const button = event.currentTarget;
    const circle = document.createElement('span');
    const diameter = Math.max(button.clientWidth, button.clientHeight);
    const radius = diameter / 2;

    const rect = button.getBoundingClientRect();
    const clientX = event.touches ? event.touches[0].clientX : event.clientX;
    const clientY = event.touches ? event.touches[0].clientY : event.clientY;

    circle.style.width = circle.style.height = `${diameter}px`;
    circle.style.left = `${clientX - rect.left - radius}px`;
    circle.style.top = `${clientY - rect.top - radius}px`;
    circle.classList.add('ripple-effect');

    const ripple = button.querySelector('.ripple-effect');
    if (ripple) {
        ripple.remove();
    }

    button.appendChild(circle);
}

function setupEventListeners() {
    // Attach Material Ripple Effect
    document.querySelectorAll('.btn-primary, .btn-secondary, .nav-item, .icon-btn').forEach(btn => {
        btn.classList.add('ripple');
        btn.addEventListener('mousedown', createRipple);
        btn.addEventListener('touchstart', createRipple, { passive: true });
    });

    if (ui.elements.dateInput) {
        ui.elements.dateInput.addEventListener('input', ui.updateDateDisplay);
        ui.elements.dateInput.addEventListener('change', ui.updateDateDisplay);
        ui.elements.dateInput.addEventListener('click', () => {
            try {
                ui.elements.dateInput.showPicker();
            } catch (e) {
                // Algunos navegadores no lo admiten: el campo de fecha sigue funcionando
            }
        });
    }

    document.addEventListener('click', (e) => {
        const navItem = e.target.closest('.nav-item');
        if (navItem) {
            const targetId = navItem.getAttribute('data-target');
            if (targetId) {
                e.preventDefault();
                if (targetId !== 'view-points') plan.collapsePlan();
                ui.setActiveView(targetId);

                if (targetId === 'view-stats') {
                    charts.updateDashboard();
                } else if (targetId === 'view-historique') {
                    ui.renderHistory();
                } else if (targetId === 'view-notes') {
                    ui.renderNotes();
                } else if (targetId === 'view-points') {
                    points.renderPointsList();
                    plan.openPlanView();
                }
            }
        }
    });

    if (ui.elements.filterMonth) {
        [
            ui.elements.filterMonth,
            ui.elements.filterEtage,
            ui.elements.filterLocataire,
            ui.elements.filterTache,
            ui.elements.filterCategorie,
            ui.elements.filterDescription
        ].forEach(control => {
            if (control) control.addEventListener('change', charts.onStatsFiltersChange);
        });

        if (ui.elements.clearFiltersBtn) {
            ui.elements.clearFiltersBtn.addEventListener('click', charts.resetStatsFilters);
        }
        charts.initStatsFilters();
    }

    if (ui.elements.filterHistoryMonth) {
        [
            ui.elements.filterHistoryMonth,
            ui.elements.filterHistoryEtage,
            ui.elements.filterHistoryLocataire,
            ui.elements.filterHistoryTache,
            ui.elements.filterHistoryCategorie,
            ui.elements.filterHistoryPoint
        ].forEach(control => {
            if (control) control.addEventListener('change', charts.onHistoryFiltersChange);
        });
        if (ui.elements.clearHistoryFiltersBtn) {
            ui.elements.clearHistoryFiltersBtn.addEventListener('click', charts.resetHistoryFilters);
        }
        if (ui.elements.historyActiveFilters) {
            ui.elements.historyActiveFilters.addEventListener('click', (event) => {
                if (event.target.closest('[data-clear-history-filters]')) charts.resetHistoryFilters();
            });
        }
        ui.initHistoryControls();
    }

    if (ui.elements.tacheSelect) {
        ui.elements.tacheSelect.addEventListener('change', (e) => {
            const val = (e.target.value || "").trim().toLowerCase();
            
            ui.elements.groupBon.classList.add('hidden-field');
            ui.elements.groupSoumission.classList.add('hidden-field');
            ui.elements.groupTacheNum.classList.add('hidden-field');
            ui.elements.numBonInput.required = false;
            ui.elements.numSoumissionInput.required = false;
            ui.elements.numTacheInput.required = false;
            ui.elements.numBonInput.value = "";
            ui.elements.numSoumissionInput.value = "";
            ui.elements.numTacheInput.value = "";
            
            if (val.includes('bon') || val.includes('trabajo') || val.includes('travail')) {
                ui.elements.groupBon.classList.remove('hidden-field');
                ui.elements.numBonInput.required = true;
            } else if (val.includes('soumission')) {
                ui.elements.groupSoumission.classList.remove('hidden-field');
                ui.elements.numSoumissionInput.required = true;
            } else if (val.includes('tourn') || val.includes('ronde')) {
                ui.elements.groupTacheNum.classList.remove('hidden-field');
                ui.elements.numTacheInput.required = true;
            }
        });
    }

    if (ui.elements.catSelect) {
        ui.elements.catSelect.addEventListener('change', (e) => {
            const selectedCat = (e.target.value || "").trim();

            let filteredOpts = store.appOptions.opciones || [];
            if (selectedCat !== "") {
                filteredOpts = filteredOpts.filter(opt => opt.categorie === selectedCat);
            }

            ui.populateDescriptionSelect(filteredOpts);
            if (!ui.elements.descSelect.value) ui.elements.idInput.value = "";
        });
    }

    if (ui.elements.descSelect) {
        ui.elements.descSelect.addEventListener('change', (e) => {
            const selectedDesc = (e.target.value || "").trim();
            // Dos artículos pueden compartir descripción: el ID sale de la opción elegida, no de la primera coincidencia
            const selectedOption = e.target.selectedOptions[0];
            const selectedId = selectedOption ? (selectedOption.dataset.id || "") : "";
            const opciones = store.appOptions.opciones || [];
            const foundOpt = opciones.find(opt => opt.description === selectedDesc && (!selectedId || opt.id === selectedId));

            if (foundOpt) {
                ui.elements.idInput.value = foundOpt.id || "";
                const optCat = foundOpt.categorie || "";
                if (optCat && (ui.elements.catSelect.value || "").trim() !== optCat) {
                    ui.elements.catSelect.value = optCat;
                    ui.populateDescriptionSelect(opciones.filter(opt => opt.categorie === optCat));
                }
            } else {
                ui.elements.idInput.value = "";
            }
        });
    }

    let isSubmitting = false;
    if (ui.elements.form) {
        ui.elements.form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (isSubmitting) return;
            
            const formData = new FormData(ui.elements.form);
            const qtyRaw = parseInt(formData.get('quantite'));
            const record = {
                uuid: generateUUID(),
                fecha: formData.get('date'),
                id_item: formData.get('id_item') || "", 
                description: formData.get('description') || "",
                categorie: formData.get('categorie') || "",
                quantite: isNaN(qtyRaw) || qtyRaw < 1 ? 1 : qtyRaw,
                locataire: formData.get('locataire') || "",
                etage: formData.get('etage') || "",
                tache: formData.get('tache') || "",
                num_bon: formData.get('num_bon') || "",
                num_soumission: formData.get('num_soumission') || "",
                num_tache: formData.get('num_tache') || "",
                note: formData.get('note') || "",
                zone: normalizeZone(formData.get('zone')),
                num_point: normalizePointNumber(formData.get('num_point')),
                // El motivo ya no se pide (va en la nota si hace falta); al modificar se conserva el de la hoja
                motif: "",
                produit_retire: ""
            };

            // Código completo del punto (10-Z24-05): se guarda ya armado para buscarlo y filtrarlo en la hoja
            record.point = pointCode(record.etage, record.zone, record.num_point);

            // El precio queda guardado en el registro: un cambio de precio futuro no altera este costo
            const editedRecord = store.editingRecordUuid
                ? store.getAllRecords().find(r => r.uuid === store.editingRecordUuid)
                : null;
            if (editedRecord) {
                record.motif = editedRecord.motif || "";
                record.produit_retire = editedRecord.produit_retire || "";
            }
            const keepsStoredPrice = editedRecord
                && editedRecord.id_item === record.id_item
                && parsePrice(editedRecord.prix) !== null;
            record.prix = keepsStoredPrice ? editedRecord.prix : (charts.getCatalogPrice(record) ?? "");

            // Un número de punto sin zona no forma el código: se avisa antes de guardar
            if (record.num_point && !record.zone) {
                const keepGoing = await ui.showConfirm("⚠️ Le N° point n'a pas de zone : le code du point ne sera pas formé. Voulez-vous enregistrer quand même ?");
                if (!keepGoing) return;
            }

            // Número de bon o tournée vacío o con una forma rara (p. ej. una cifra de más): se pide confirmación
            const numberWarnings = docNumberWarnings(record, store.getAllRecords());
            if (numberWarnings.length > 0) {
                const keepGoing = await ui.showConfirm(`⚠️ ${numberWarnings.join(' ')} Voulez-vous enregistrer quand même ?`);
                if (!keepGoing) return;
            }

            // El mismo reemplazo ya registrado (aquí o en otro teléfono), aunque sea con otra cantidad
            const duplicates = findPossibleDuplicates(record, store.getAllRecords(), store.editingRecordUuid || '');
            if (duplicates.length > 0) {
                const others = duplicates.length > 1 ? ` (et ${duplicates.length - 1} autre${duplicates.length > 2 ? 's' : ''})` : '';
                const isConfirmed = await ui.showConfirm(`⚠️ Cette ligne ressemble à une ligne déjà enregistrée : ${describeRecordLine(duplicates[0])}${others}. Voulez-vous vraiment l'enregistrer ?`);
                if (!isConfirmed) return;
            }

            // Otro artículo en un punto que ya tiene el suyo: Points puede pasar al artículo nuevo.
            // Al modificar una línea solo si se cambió su artículo: corregir la fecha de un reemplazo
            // antiguo no debe proponer volver al artículo de entonces.
            let pointUpdate = null;
            const current = record.point ? store.findPoint(record.point) : null;
            const articleOf = (r) => r.id_item || r.description || '';
            const articleChanged = !editedRecord || articleOf(editedRecord) !== articleOf(record);
            if (current && (current.id_item || current.description) && articleChanged) {
                const updated = pointAfterReferenceChange(current, record);
                if (updated) {
                    const before = `${current.description || current.id_item || '—'}${current.quantite !== '' ? ` (qté ${current.quantite})` : ''}`;
                    const after = `${updated.description || updated.id_item} (qté ${updated.quantite})`;
                    const accept = await ui.showConfirm(`Article différent de celui du point ${record.point}. Mettre à jour le point : ${before} → ${after} ?`);
                    if (accept) pointUpdate = updated;
                }
            }

            isSubmitting = true;
            const submitBtn = ui.elements.form.querySelector('button[type="submit"]');
            if (submitBtn) submitBtn.disabled = true;

            try {
                if (store.editingRecordUuid) {
                    await api.editRecord(store.editingRecordUuid, record);
                    // Modificación rechazada (sin conexión o error): el punto tampoco cambia
                    if (store.editingRecordUuid) pointUpdate = null;
                } else if (store.apiUrl) {
                    await api.saveRecordToCloud(record);
                } else {
                    if (!store.addRecordLocally(record)) {
                        ui.notifyStorageFull();
                        return;
                    }
                    if (navigator.vibrate) navigator.vibrate([200]);
                    ui.showSavedToast("Enregistré localement (Mode test). Configurez Google Sheets pour enregistrer dans le cloud.", "info", record.uuid);
                    store.addToHistory(record);
                    ui.resetFormAndRefresh(ui.shouldKeepVisit());
                    api.refreshViews();
                }
                // Sin aviso aparte: no debe tapar el aviso de guardado (con su botón para deshacer)
                if (pointUpdate) {
                    if (!store.savePoint(pointUpdate)) ui.notifyStorageFull(`la ligne est enregistrée, mais la fiche du point ${record.point} n'a pas été mise à jour`, '');
                    api.refreshViews();
                }
            } catch (err) {
                console.error("Submit Handler Error:", err);
                ui.showToast("Une erreur est survenue lors de l'enregistrement.", "error");
            } finally {
                isSubmitting = false;
                if (submitBtn) submitBtn.disabled = false;
            }
        });
    }

    ui.initEntryForm();

    const clearFormBtn = document.getElementById('clear-form-btn');
    if (clearFormBtn) {
        clearFormBtn.addEventListener('click', () => {
            store.setEditingRecordUuid(null);
            ui.resetFormAndRefresh();
        });
    }

    if (ui.elements.keepVisitInput) {
        ui.elements.keepVisitInput.checked = store.getKeepVisit();
        ui.elements.keepVisitInput.addEventListener('change', () => {
            store.setKeepVisit(ui.elements.keepVisitInput.checked);
        });
    }

    if (ui.elements.syncStatus) {
        ui.elements.syncStatus.addEventListener('click', () => {
            if (!navigator.onLine) {
                ui.showToast("Pas de connexion pour le moment. Les enregistrements seront envoyés au retour du réseau.", "info");
            } else if (store.syncQueue.length > 0) {
                api.syncOfflineQueue();
            }
        });
    }

    const printReportBtn = document.getElementById('btn-print-report');
    if (printReportBtn) {
        printReportBtn.addEventListener('click', () => charts.printMonthlyReport());
    }

    if (ui.elements.saveConfigBtn) {
        ui.elements.saveConfigBtn.addEventListener('click', async () => {
            const newUrl = ui.elements.configInput.value.trim();
            const newToken = ui.elements.configTokenInput ? ui.elements.configTokenInput.value.trim() : "";
            if (newUrl === store.apiUrl) {
                store.setApiToken(newToken);
                if (newUrl) {
                    ui.setConnectionStatus("Configuré. Connexion...", true);
                    api.fetchDataFromCloud();
                } else {
                    ui.setConnectionStatus("Non configuré", false);
                }
                return;
            }
            // Otra hoja (o el modo de prueba): lo pendiente se queda con la dirección actual, sin enviarse
            // a la nueva ni borrarse; sale si se vuelve a configurar la dirección actual
            const pending = store.pendingCountFor(store.apiUrl);
            if (pending > 0) {
                const message = pending === 1
                    ? "Il reste 1 élément en attente d'envoi pour l'adresse actuelle. Il ne sera pas envoyé à la nouvelle adresse : il reste sur l'appareil et partira si vous revenez à l'adresse actuelle. Changer d'adresse ?"
                    : `Il reste ${pending} éléments en attente d'envoi pour l'adresse actuelle. Ils ne seront pas envoyés à la nouvelle adresse : ils restent sur l'appareil et partiront si vous revenez à l'adresse actuelle. Changer d'adresse ?`;
                if (!await ui.showConfirm(message)) return;
            }
            store.setApiToken(newToken);
            store.setApiUrl(newUrl);
            // La app se vuelve a abrir solo con los datos de la otra hoja (listas, planos, inventario…)
            window.location.reload();
        });
    }

    if (ui.elements.syncBtn) {
        ui.elements.syncBtn.addEventListener('click', () => {
            if (store.apiUrl) {
                if (store.syncQueue.length > 0) {
                    api.syncOfflineQueue();
                } else {
                    api.fetchDataFromCloud();
                }
            } else {
                ui.showToast("Vous devez d'abord configurer l'URL de Google Sheets.", "warning");
            }
        });
    }

    if (ui.elements.reloadAppBtn) {
        ui.elements.reloadAppBtn.addEventListener('click', async () => {
            const isConfirmed = await ui.showConfirm("Voulez-vous vider le cache et recharger l'application pour appliquer les mises à jour ?");
            if (isConfirmed) {
                if ('serviceWorker' in navigator) {
                    const registrations = await navigator.serviceWorker.getRegistrations();
                    for (let registration of registrations) {
                        await registration.unregister();
                    }
                }
                if (window.caches) {
                    const keys = await caches.keys();
                    for (let key of keys) {
                        await caches.delete(key);
                    }
                }
                window.location.reload(true);
            }
        });
    }

    const stepperMinus = document.getElementById('stepper-minus');
    const stepperPlus = document.getElementById('stepper-plus');
    const quantiteInput = document.getElementById('quantite');

    if (stepperMinus && stepperPlus && quantiteInput) {
        stepperMinus.addEventListener('click', () => {
            let val = parseInt(quantiteInput.value) || 1;
            if (val > 1) quantiteInput.value = val - 1;
        });
        stepperPlus.addEventListener('click', () => {
            let val = parseInt(quantiteInput.value) || 0;
            quantiteInput.value = val + 1;
        });
    }

    // [FIX M-4] Debounce: espera 250ms antes de buscar para no reconstruir la lista en cada tecla
    if (ui.elements.searchHistory) {
        ui.elements.searchHistory.addEventListener('input', debounce(ui.renderHistory, 250));
    }

    if (ui.elements.saveNoteBtn && ui.elements.noteTextInput) {
        ui.elements.saveNoteBtn.addEventListener('click', () => {
            const text = ui.elements.noteTextInput.value.trim();
            if (text) {
                const colorRadio = document.querySelector('input[name="note_color"]:checked');
                const color = colorRadio ? colorRadio.value : 'note-blue';
                
                if (store.editingNoteId) {
                    if (!store.editNote(store.editingNoteId, text, color)) {
                        ui.notifyStorageFull("la note n'a pas été modifiée", 'Le texte est conservé pour réessayer.');
                        return;
                    }
                    store.setEditingNoteId(null);
                    ui.elements.saveNoteBtn.innerHTML = '<span aria-hidden="true" class="material-symbols-rounded">save</span> Enregistrer la Note';
                    const cancelBtn = document.getElementById('cancel-edit-note-btn');
                    if (cancelBtn) cancelBtn.style.display = 'none';
                    ui.showToast('Note modifiée !', 'success');
                } else {
                    if (!store.addNote(text, color)) {
                        ui.notifyStorageFull("la note n'a pas été enregistrée", 'Le texte est conservé pour réessayer.');
                        return;
                    }
                    ui.showToast('Note enregistrée !', 'success');
                }
                
                ui.elements.noteTextInput.value = '';
                const defaultColor = document.querySelector('input[name="note_color"][value="note-blue"]');
                if (defaultColor) defaultColor.checked = true;
                
                ui.renderNotes();
            } else {
                ui.showToast('La note ne peut pas être vide.', 'error');
            }
        });
    }

    if (ui.elements.notesListContainer) {
        ui.elements.notesListContainer.addEventListener('click', (e) => {
            const checkbox = e.target.closest('.note-checkbox');
            if (checkbox) {
                const id = checkbox.getAttribute('data-id');
                if (!store.toggleNoteCompletion(id)) ui.notifyStorageFull("la note n'a pas été modifiée", '');
                ui.renderNotes();
            }
        });
    }

    const clearCompletedBtn = document.getElementById('clear-completed-notes-btn');
    if (clearCompletedBtn) {
        clearCompletedBtn.addEventListener('click', () => {
            if (!store.clearCompletedNotes()) {
                ui.notifyStorageFull("les notes terminées n'ont pas été supprimées", '');
                return;
            }
            ui.renderNotes();
            ui.showToast('Notes nettoyées', 'success');
        });
    }

}

