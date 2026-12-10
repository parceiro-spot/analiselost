/* =====================================================================
   ANÁLISE PRÉ FATURA
   Lê a aba "Lost pack" ou "Lost" das planilhas de pré fatura, organiza por quinzena
   (1ª e 2ª) e monta as análises de regionais, bases e motoristas ofensores.
   ===================================================================== */
(function () {
  'use strict';

  var LS_KEY = 'spot_prefatura_v1';
  var MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var MONTH_ABBR = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  var REGIONALS = ['ESPÍRITO SANTO', 'MINAS GERAIS', 'BAHIA', 'SÃO PAULO', 'RIO DE JANEIRO', 'OUTRAS', 'SEM BASE'];
  var REGIONAL_SHORT = { 'ESPÍRITO SANTO': 'ES', 'MINAS GERAIS': 'MG', 'BAHIA': 'BA', 'SÃO PAULO': 'SP', 'RIO DE JANEIRO': 'RJ', 'OUTRAS': 'Outras', 'SEM BASE': 'Sem base' };
  var REGIONAL_COLORS = { 'MINAS GERAIS': '#8dc63f', 'ESPÍRITO SANTO': '#26c6da', 'RIO DE JANEIRO': '#ffd700', 'SÃO PAULO': '#b388ff', 'BAHIA': '#ff8a3d', 'OUTRAS': '#29b6f6', 'SEM BASE': '#8a8a8a' };
  var PALETTE = ['#8dc63f', '#ff9800', '#ff5252', '#e040fb', '#29b6f6', '#ffd700', '#26a69a', '#a8de4a', '#7e57c2', '#ec407a', '#66bb6a', '#42a5f5'];

  var state = {
    imports: [],
    rawEntries: [],
    entries: [],
    repeats: [],
    nameRefs: new Map(),
    keys: [],
    filters: { from: '', to: '', regional: 'TODOS', base: 'TODAS', tipo: 'TODOS', search: '', preset: 'tudo' },
    page: 'geral',
    driverMin: 0,
    driverTop: '20',
    driverRepeat: false,
    driverSort: 'valor',
    tempoAgrup: 'mes',
    tempoModo: 'total',
    tempoMetrica: 'valor',
    tempoAcumulado: false,
    baseDetail: null,
    driverDetail: null,
    compLost: [],
    compRows: [],
    compMonths: [],
    compSignature: '',
    compVisibleLimit: 500,
    showSimulatedValue: false
  };
  var charts = {};
  var driverMapCache = null;
  var driverMapCacheSignature = '';

  /* ---------------------------------------------------------------- utils */
  function $(id) { return document.getElementById(id); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function normKey(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function fmtBRL(v) {
    return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function fmtInt(v) { return (Number(v) || 0).toLocaleString('pt-BR'); }
  function fmtPct(v, digits) { return (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: digits == null ? 1 : digits, maximumFractionDigits: digits == null ? 1 : digits }) + '%'; }
  function fmtShortBRL(v) {
    var n = Number(v) || 0;
    if (Math.abs(n) >= 1000000) return 'R$ ' + (n / 1000000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
    if (Math.abs(n) >= 1000) return 'R$ ' + (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
    return 'R$ ' + n.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  }
  function toNumber(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var s = String(v).trim().replace(/[R$\s]/g, '');
    if (!s) return 0;
    if (s.indexOf(',') > -1 && s.indexOf('.') > -1) s = s.replace(/\./g, '').replace(',', '.');
    else if (s.indexOf(',') > -1) s = s.replace(',', '.');
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }
  function isoFromDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function parseDateValue(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) return isoFromDate(v);
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      var d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
      return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    }
    var s = String(v).trim();
    var m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
    if (m) {
      var y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
      return y + '-' + pad2(+m[2]) + '-' + pad2(+m[1]);
    }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    return '';
  }
  function dateBR(iso) {
    if (!iso) return '—';
    var p = iso.split('-');
    if (p.length !== 3) return iso;
    return p[2] + '/' + p[1] + '/' + p[0];
  }
  function downloadCsv(filename, rows) {
    var csv = '\ufeff' + rows.map(function (r) {
      return r.map(function (c) {
        var s = String(c == null ? '' : c);
        return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(';');
    }).join('\r\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  }

  /* ------------------------------------------------------- base/regional */
  function normBase(v) {
    var b = String(v == null ? '' : v).toUpperCase().replace(/\s+/g, '');
    if (!b) return '';
    if (/^(NAN|NONE|NULL|-)$/.test(b)) return '';
    return b;
  }
  function isUnassignedBase(base) { return /^(BRN|BRX|BRD)(?:\d|$)/i.test(String(base || '')); }
  var UF_REGION = { ES: 'ESPÍRITO SANTO', MG: 'MINAS GERAIS', BA: 'BAHIA', SP: 'SÃO PAULO', RJ: 'RIO DE JANEIRO' };
  function regionalFromBase(base) {
    var b = (base || '').toUpperCase();
    if (!b) return 'SEM BASE';
    if (b.indexOf('BR') === 0 && b.length >= 4) {
      var uf = b.slice(2, 4);
      if (UF_REGION[uf]) return UF_REGION[uf];
      return 'OUTRAS';
    }
    if (/^(SES|EES|EBA)/.test(b)) return 'ESPÍRITO SANTO';
    if (/^(SMG|EMG)/.test(b)) return 'MINAS GERAIS';
    if (/^SBA/.test(b)) return 'BAHIA';
    if (/^(SRJ|ERJ)/.test(b)) return 'RIO DE JANEIRO';
    if (/^SSP/.test(b)) return 'SÃO PAULO';
    if (/^E[A-Z]/.test(b)) return 'OUTRAS';
    return 'OUTRAS';
  }
  function tipoFromBase(base, tipoRaw) {
    var t = String(tipoRaw == null ? '' : tipoRaw).trim().toUpperCase();
    if (t === 'SVC' || t === 'XPT') return t;
    var b = (base || '').toUpperCase();
    if (!b) return 'N/D';
    if (/^S/.test(b) || b.indexOf('BR') === 0) return 'SVC';
    if (/^E/.test(b)) return 'XPT';
    return 'N/D';
  }

  /* ------------------------------------------------------------ quinzena */
  function qKey(year, month, q) { return year + '-' + pad2(month) + '-Q' + q; }
  function qParts(key) {
    var p = String(key || '').split('-');
    return { year: +p[0], month: +p[1], q: +String(p[2] || 'Q1').replace('Q', '') || 1 };
  }
  function qLabel(key) {
    var p = qParts(key);
    if (!p.year || !p.month) return key;
    return (p.q === 1 ? '1ª' : '2ª') + ' quinzena · ' + MONTH_ABBR[p.month - 1] + '/' + p.year;
  }
  function excludedReasonText(keys) {
    var allowed = keys ? new Set(keys) : null, groups = new Map();
    state.repeats.forEach(function (repeat) {
      var first = repeat.occurrences[0];
      if (!first) return;
      repeat.occurrences.forEach(function (occurrence) {
        if (!occurrence.repeatExcluded || (allowed && !allowed.has(occurrence.q))) return;
        var firstParts = qParts(first.q), monthKey = firstParts.year + '-' + pad2(firstParts.month);
        var group = groups.get(monthKey) || { year: firstParts.year, month: firstParts.month, qs: new Set() };
        group.qs.add(firstParts.q);
        groups.set(monthKey, group);
      });
    });
    return Array.from(groups.values()).sort(function (a, b) { return (a.year - b.year) || (a.month - b.month); }).map(function (group) {
      var qs = Array.from(group.qs).sort();
      return (qs.length > 1 ? 'quinzenas anteriores (' : 'quinzena anterior (') + MONTHS[group.month - 1].toUpperCase() + ')';
    }).join(' e ');
  }
  function qShort(key) {
    var p = qParts(key);
    return (p.q === 1 ? '1ªQ' : '2ªQ') + ' ' + MONTH_ABBR[p.month - 1] + '/' + String(p.year).slice(2);
  }
  function monthLabel(monthKey) {
    var p = String(monthKey).split('-');
    return MONTH_ABBR[+p[1] - 1] + '/' + p[0];
  }
  function sortKeys(keys) {
    return keys.slice().sort(function (a, b) {
      var pa = qParts(a), pb = qParts(b);
      return (pa.year - pb.year) || (pa.month - pb.month) || (pa.q - pb.q);
    });
  }
  function packageNameFromDescription(description, fallback) {
    var text = String(description || '');
    var named = text.match(/(?:PACOTE\s+PERDIDO|LOST\s+PACKAGES?\s+PENALTY)\s*:?\s*([A-Z0-9]{5,})/i);
    if (named) return named[1].toUpperCase();
    return String(fallback || '').trim() || '—';
  }
  function packageNumberFromDescription(description, fallback) {
    /* O ID do pacote fica no fim da descrição. Não depender do primeiro dígito:
       há relatórios em que o código não começa por 4. */
    var numbers = String(description || '').match(/\b\d{8,}\b/g);
    return numbers && numbers.length ? numbers[numbers.length - 1] : (String(fallback || '').trim() || '—');
  }
  function logisticUrl(number) {
    var n = String(number || '').replace(/\D/g, '');
    return n && n.length >= 8 ? 'https://envios.adminml.com/logistics/package-management/package/' + encodeURIComponent(n) : '';
  }
  function allQuinzenaKeysBetween(first, last) {
    var a = qParts(first), b = qParts(last), out = [];
    if (!a.year || !a.month || !b.year || !b.month) return [];
    var start = a.year * 12 + a.month - 1, end = b.year * 12 + b.month - 1;
    if (start > end || (start === end && a.q > b.q)) { var tmp = a; a = b; b = tmp; start = a.year * 12 + a.month - 1; end = b.year * 12 + b.month - 1; }
    for (var cursor = start; cursor <= end; cursor++) {
      var year = Math.floor(cursor / 12), month = cursor % 12 + 1;
      if (cursor === start && a.q === 2) out.push(qKey(year, month, 2));
      else { out.push(qKey(year, month, 1)); out.push(qKey(year, month, 2)); }
    }
    var lastKey = qKey(b.year, b.month, b.q);
    return out.filter(function (k) { return sortKeys([k, lastKey])[1] === lastKey || k === lastKey; }).filter(function (k) {
      var p = qParts(k); return (p.year * 12 + p.month - 1 < b.year * 12 + b.month - 1) || (p.year === b.year && p.month === b.month && p.q <= b.q);
    });
  }
  function monthFromText(text) {
    var t = normKey(text);
    for (var i = 0; i < MONTHS.length; i++) {
      if (t.indexOf(MONTHS[i]) > -1) return i + 1;
    }
    var abbr = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    for (var j = 0; j < abbr.length; j++) {
      if (new RegExp('(^|[^a-z])' + abbr[j] + '([^a-z]|$)').test(t)) return j + 1;
    }
    return 0;
  }
  function quinzenaFromText(text) {
    var t = normKey(text);
    /* Os arquivos reais usam formatos como "1º-quinzen...", "1Q" e
       "2ª quinzena". Aceitar pontuação e o início de "quinzena" evita
       cair silenciosamente na 1ª quinzena. */
    var m = t.match(/(?:^|[^0-9])([12])\s*(?:a|o|º|ª)?\s*[-_.:\/]?\s*(?:q\b|quinzen)/);
    if (m) return +m[1];
    m = t.match(/q\s*([12])\b/);
    if (m) return +m[1];
    m = t.match(/quinzena\s*([12])\b/);
    if (m) return +m[1];
    return 0;
  }

  /* -------------------------------------------------------------- storage */
  var PF_DB_NAME = 'spot_prefatura_db_v1';
  var pfDbPromise = null;
  function openPrefaturaDB() {
    if (pfDbPromise) return pfDbPromise;
    pfDbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('IndexedDB indisponível')); return; }
      var req = indexedDB.open(PF_DB_NAME, 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains('app')) req.result.createObjectStore('app', { keyPath: 'key' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('Não foi possível abrir o armazenamento')); };
    });
    return pfDbPromise;
  }
  function importNameKey(name) {
    return normKey(name).replace(/\.(xlsx|xlsm|xls)$/i, '').replace(/(\s*\(\d+\)|_+\d+_+)\s*$/g, '').replace(/[_\s]+/g, ' ').trim();
  }
  function normalizeImport(raw) {
    var rows = Array.isArray(raw.rows) ? raw.rows : [];
    return {
      id: raw.id || ('pf-' + Math.random().toString(36).slice(2, 9)),
      fileName: raw.fileName || 'planilha',
      sheetName: raw.sheetName || 'Lost pack',
      quinzena: raw.quinzena || '',
      importedAt: raw.importedAt || new Date().toISOString(),
      rows: rows,
      total: Number(raw.total) || rows.reduce(function (a, r) { return a + (Number(r[4]) || 0); }, 0),
      count: rows.length
    };
  }
  async function loadStore() {
    var loaded = false;
    try {
      var db = await openPrefaturaDB();
      var record = await new Promise(function (resolve, reject) {
        var tx = db.transaction('app', 'readonly');
        var req = tx.objectStore('app').get('imports');
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
      });
      if (record && Array.isArray(record.imports)) {
        state.imports = record.imports.map(normalizeImport);
        loaded = true;
      }
    } catch (e) { console.warn('Pré fatura: IndexedDB indisponível; tentando armazenamento legado.', e); }
    if (loaded) return;
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && Array.isArray(data.imports)) state.imports = data.imports.map(normalizeImport);
    } catch (e) { console.warn('Pré fatura: não foi possível ler o armazenamento.', e); }
    if (state.imports.length) await saveStore(false);
  }
  async function saveStore(showError) {
    var payload = { v: 2, imports: state.imports };
    try {
      var db = await openPrefaturaDB();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction('app', 'readwrite');
        tx.objectStore('app').put({ key: 'imports', v: 2, imports: state.imports, savedAt: new Date().toISOString() });
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
      try { localStorage.removeItem(LS_KEY); } catch (ignore) { }
      return true;
    } catch (e) {
      console.warn('Pré fatura: falha ao gravar no IndexedDB; usando localStorage.', e);
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(payload));
        return true;
      } catch (fallbackError) {
        console.error(fallbackError);
        if (showError !== false) alert('Não foi possível salvar no navegador. O armazenamento está cheio; exclua planilhas antigas e tente novamente.');
        return false;
      }
    }
  }
  function hasEntryValue(v) {
    var value = normKey(v);
    return value !== '' && value !== '—' && value !== 'sem base' && value !== 'nao informado' && value !== 'n/d';
  }
  function mergeEntryField(current, incoming) {
    return hasEntryValue(current) ? current : incoming;
  }
  function entryPackageKey(entry) {
    var number = String(entry.packageNumber || entry.pkg || '').trim();
    if (/^\d{8,}$/.test(number)) return 'id:' + number;
    var name = normKey(entry.packageName || '');
    return name && name !== '—' ? 'name:' + name : '';
  }
  function entryDetailKey(entry) {
    return normKey(entry && (entry.description || entry.packageName || entry.pkg || ''));
  }
  function mergeDuplicateEntries(entries) {
    var merged = [], byKey = new Map(), firstByPackage = new Map(), repeatMap = new Map();
    var ordered = entries.slice().sort(function (a, b) {
      var aq = qParts(a.q), bq = qParts(b.q);
      return (aq.year - bq.year) || (aq.month - bq.month) || (aq.q - bq.q) ||
        String(a.importedAt || '').localeCompare(String(b.importedAt || '')) ||
        (a.importOrder || 0) - (b.importOrder || 0);
    });
    ordered.forEach(function (entry) {
      var packageKey = entryPackageKey(entry);
      /* Sem identificador confiável, não deduplicar: duas linhas sem ID podem
         ser pacotes diferentes. A chave é global para capturar reincidência
         entre meses diferentes, não apenas entre 1Q e 2Q. */
      /* Duas planilhas da mesma quinzena podem ser cópias do mesmo relatório:
         consolidar nesse escopo impede somar o mesmo pacote duas vezes. Mas
         1Q e 2Q são períodos diferentes e precisam continuar separados para
         a comparação; por isso a chave de contabilização inclui a quinzena. */
      var countKey = packageKey ? String(entry.q || '') + '|' + packageKey : '';
      var key = countKey;
      if (!key) { merged.push(entry); return; }
      var index = byKey.get(key);
      if (index == null) {
        /* A mesma ID em outra quinzena continua contabilizada no novo período,
           mas é registrada como reincidente para auditoria. */
        var previous = firstByPackage.get(packageKey);
        if (previous && previous.q !== entry.q) {
          var crossQRepeat = repeatMap.get(packageKey);
          if (!crossQRepeat) {
            crossQRepeat = { key: entry.packageNumber || entry.pkg || packageKey.replace(/^id:/, ''), first: previous, occurrences: [previous] };
            repeatMap.set(packageKey, crossQRepeat);
          }
          /* só sai da soma se for o MESMO ID com a MESMA informação e o MESMO valor */
          var sameDetail = !!entryDetailKey(previous) && entryDetailKey(previous) === entryDetailKey(entry) && Math.abs((Number(previous.value) || 0) - (Number(entry.value) || 0)) < 0.005;
          if (sameDetail) {
            entry.repeatExcluded = true;
            entry.repeatReason = 'Mesmo ID, mesma informação e mesmo valor de uma quinzena anterior; o valor foi retirado da soma simulada para não duplicar a cobrança.';
          } else {
            entry.repeatReason = 'ID repetido, mas a informação ou o valor mudou; o valor foi mantido na nova quinzena.';
          }
          crossQRepeat.occurrences.push(entry);
          if (sameDetail) return;
        } else if (!previous) {
          firstByPackage.set(packageKey, entry);
        }
        byKey.set(key, merged.length);
        merged.push(entry);
        return;
      }
      var first = merged[index];
      /* Cópia da mesma ID na mesma quinzena: contabiliza uma vez e apenas
         completa os campos que estiverem ausentes na primeira linha. */
      first.base = mergeEntryField(first.base, entry.base);
      first.baseName = mergeEntryField(first.baseName, entry.baseName);
      first.regional = mergeEntryField(first.regional, entry.regional);
      first.tipo = mergeEntryField(first.tipo, entry.tipo);
      first.driver = mergeEntryField(first.driver, entry.driver);
      first.driverKey = mergeEntryField(first.driverKey, entry.driverKey);
      first.plate = mergeEntryField(first.plate, entry.plate);
      first.date = mergeEntryField(first.date, entry.date);
      first.pkg = mergeEntryField(first.pkg, entry.pkg);
      first.route = mergeEntryField(first.route, entry.route);
      first.description = mergeEntryField(first.description, entry.description);
      first.packageName = mergeEntryField(first.packageName, entry.packageName);
      first.packageNumber = mergeEntryField(first.packageNumber, entry.packageNumber);
    });
    return {
      entries: merged,
      repeats: Array.from(repeatMap.values()).map(function (repeat) {
        return {
          key: repeat.key,
          firstQ: repeat.first.q,
          firstValue: repeat.first.value,
          occurrences: repeat.occurrences.map(function (entry) {
            return { q: entry.q, value: entry.value, driver: entry.driver, base: entry.baseName || entry.base, date: entry.date, file: entry.imp };
          })
        };
      })
    };
  }
  function buildEntries() {
    var out = [];
    state.imports.forEach(function (imp, importOrder) {
      (imp.rows || []).forEach(function (r) {
        var rawBase = normBase(r[0]);
        var base = isUnassignedBase(rawBase) ? '' : rawBase;
        var baseName = String(r[9] != null && r[9] !== '' ? r[9] : (r[0] || rawBase)).trim() || 'SEM BASE';
        var value = Number(r[4]) || 0;
        if (!value && !base) return;
        var driver = String(r[2] || '').trim() || 'NÃO INFORMADO';
        out.push({
          imp: imp.id,
          importedAt: imp.importedAt,
          importOrder: importOrder,
          q: imp.quinzena,
          base: base || 'SEM BASE',
          baseName: baseName,
          regional: regionalFromBase(base),
          tipo: tipoFromBase(base, r[1]),
          driver: driver,
          driverKey: normKey(driver),
          plate: r[3] || '',
          value: value,
          date: r[5] || '',
          pkg: r[6] || '',
          route: r[7] || '',
          description: String(r[8] || '').trim(),
          packageName: packageNameFromDescription(String(r[8] || ''), r[6] || ''),
          packageNumber: packageNumberFromDescription(String(r[8] || ''), r[6] || '')
        });
      });
    });
    state.rawEntries = out.slice();
    var consolidated = mergeDuplicateEntries(out);
    state.entries = consolidated.entries;
    state.repeats = consolidated.repeats;
    rebuildNameReferences();
    var importedKeys = sortKeys(Array.from(new Set(state.imports.map(function (i) { return i.quinzena; }).filter(Boolean))));
    state.keys = importedKeys.length ? allQuinzenaKeysBetween(importedKeys[0], importedKeys[importedKeys.length - 1]) : [];
  }

  /* ------------------------------------------------------------- filtros */
  function activeKeys() {
    var from = state.filters.from, to = state.filters.to;
    if (!state.keys.length) return [];
    var i0 = state.keys.indexOf(from), i1 = state.keys.indexOf(to);
    if (i0 < 0) i0 = 0;
    if (i1 < 0) i1 = state.keys.length - 1;
    if (i1 < i0) { var t = i0; i0 = i1; i1 = t; }
    return state.keys.slice(i0, i1 + 1);
  }
  function previousKeys() {
    var i0 = state.keys.indexOf(state.filters.from);
    var i1 = state.keys.indexOf(state.filters.to);
    if (i0 < 0 || i1 < 0) return [];
    if (i1 < i0) { var t = i0; i0 = i1; i1 = t; }
    var len = i1 - i0 + 1;
    var start = i0 - len;
    if (start < 0) return state.keys.slice(0, i0);
    return state.keys.slice(start, i0);
  }
  function baseFilters(keys, source) {
    var set = new Set(keys);
    var f = state.filters;
    var search = normKey(f.search);
    return (source || state.entries).filter(function (e) {
      if (!set.has(e.q)) return false;
      if (f.regional !== 'TODOS' && e.regional !== f.regional) return false;
      if (f.base !== 'TODAS' && e.base !== f.base) return false;
      if (f.tipo !== 'TODOS' && e.tipo !== f.tipo) return false;
      if (search) {
        var searchable = [e.driverKey, e.base, e.baseName, e.pkg, e.packageNumber, e.packageName, e.description, e.route].map(normKey).join(' ');
        if (searchable.indexOf(search) === -1) return false;
      }
      return true;
    });
  }
  function filteredEntries() { return baseFilters(activeKeys()); }
  function previousEntries() { return baseFilters(previousKeys()); }
  /* Valor ORIGINAL = tudo o que está nas planilhas de cada quinzena.
     Todas as planilhas da mesma quinzena (ex.: Detalhes + Descontos) entram;
     o mesmo ID dentro da MESMA quinzena conta uma vez só (mantém a primeira
     linha). IDs repetidos de quinzenas anteriores NÃO são retirados aqui:
     essa retirada é a simulação, mostrada com o olhinho aberto. */
  function originalEntries() {
    var keys = new Set(activeKeys());
    var ordered = state.rawEntries.filter(function (e) { return keys.has(e.q); }).sort(function (a, b) {
      return String(a.importedAt || '').localeCompare(String(b.importedAt || '')) ||
        (a.importOrder || 0) - (b.importOrder || 0);
    });
    var seen = new Set(), out = [];
    ordered.forEach(function (entry) {
      var pk = entryPackageKey(entry) || ('row:' + [entry.base, entry.route, entry.driverKey, entry.description, entry.value].map(normKey).join('|'));
      var k = String(entry.q || '') + '|' + pk;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(entry);
    });
    return baseFilters(activeKeys(), out);
  }
  function sumValue(list) { return list.reduce(function (a, e) { return a + e.value; }, 0); }

  function renderRepeatAlert() {
    var box = $('pfRepeatAlert'), body = $('pfRepeatBody'), valueBox = $('pfValueReasonAlert'), valueBody = $('pfValueReasonBody');
    if (!box || !body) return;
    box.hidden = !state.repeats.length;
    if (valueBox) valueBox.hidden = true;
    if (!state.repeats.length) return;
    var repeatedOccurrences = state.repeats.reduce(function (total, repeat) { return total + repeat.occurrences.length - 1; }, 0);
    var excludedOccurrences = state.repeats.reduce(function (total, repeat) { return total + repeat.occurrences.filter(function (occurrence) { return occurrence.repeatExcluded; }).length; }, 0);
    $('pfRepeatCount').textContent = fmtInt(state.repeats.length) + ' ID(s) · ' + fmtInt(repeatedOccurrences) + ' repetição(ões)' + (excludedOccurrences ? ' · ' + fmtInt(excludedOccurrences) + ' valor(es) excluído(s)' : '');
    body.innerHTML = state.repeats.slice().sort(function (a, b) { return String(a.firstQ).localeCompare(String(b.firstQ)); }).map(function (repeat) {
      var first = repeat.occurrences[0];
      var ref = state.nameRefs.get(compPackageKey(repeat.key)) || {};
      var details = repeat.occurrences.map(function (occurrence, index) {
        var reason = occurrence.repeatReason || (index === 0 ? 'Primeira ocorrência; entra normalmente na soma.' : 'Reincidência sem regra de exclusão.');
        var status = occurrence.repeatExcluded ? ' · <span class="pf-repeat-excluded">não entra na soma</span>' : '';
        return '<div><strong>' + (index === 0 ? 'Primeira: ' : 'Repetiu: ') + esc(qLabel(occurrence.q)) + '</strong> · motorista: ' + esc(meaningfulDriver(occurrence.driver) ? occurrence.driver : (ref.driver || 'NÃO INFORMADO')) + ' · base: ' + esc(meaningfulName(occurrence.base) ? occurrence.base : (ref.base || 'SEM BASE')) + ' · ' + fmtBRL(occurrence.value) + status + '<details class="pf-repeat-explanation"><summary>Por que este valor?</summary><span>' + esc(reason) + '</span></details></div>';
      }).join('');
      return '<tr><td><button type="button" class="btn-reset pf-repeat-search" data-repeat-id="' + esc(repeat.key) + '"><strong>' + esc(repeat.key) + '</strong></button></td>' +
        '<td>' + esc(qLabel(first.q)) + '<br><span class="dim">' + fmtBRL(first.value) + '</span></td>' +
        '<td class="num">' + fmtInt(repeat.occurrences.length) + '</td><td class="pf-repeat-details">' + details + '</td>' +
        '<td><button type="button" class="btn-reset pf-repeat-search" data-repeat-id="' + esc(repeat.key) + '">Ver no Motoristas</button></td></tr>';
    }).join('');
    if (valueBox && valueBody && excludedOccurrences) {
      valueBox.hidden = false;
      valueBody.innerHTML = '<p class="pf-value-reason-intro"><strong>IDs que se encontram na ' + esc(excludedReasonText()) + '.</strong> Eles foram identificados novamente com as mesmas informações e, por isso, o valor repetido não entra no total corrigido.</p>' + state.repeats.map(function (repeat) {
        var excluded = repeat.occurrences.filter(function (occurrence) { return occurrence.repeatExcluded; });
        if (!excluded.length) return '';
        return excluded.map(function (occurrence) {
          var reason = occurrence.repeatReason || 'ID e detalhe iguais à primeira ocorrência.';
          return '<div class="pf-value-reason-line"><strong>ID ' + esc(repeat.key) + '</strong> · ' + esc(qLabel(occurrence.q)) + ' · valor retirado: <b>' + fmtBRL(occurrence.value) + '</b><details class="pf-repeat-explanation"><summary>Ver motivo</summary><span>' + esc(reason) + '</span></details></div>';
        }).join('');
      }).join('');
    }
  }

  function groupBy(list, keyFn, labelFn) {
    var map = new Map();
    list.forEach(function (e) {
      var k = keyFn(e);
      if (k === undefined || k === null || k === '') return;
      var g = map.get(k);
      if (!g) {
        g = { key: k, label: labelFn ? labelFn(e) : k, value: 0, count: 0, drivers: new Set(), names: new Map(), bases: new Set(), regions: new Set(), qs: new Set() };
        map.set(k, g);
      }
      g.value += e.value;
      g.count += 1;
      g.drivers.add(e.driverKey);
      g.names.set(e.driver, (g.names.get(e.driver) || 0) + 1);
      g.bases.add(e.baseName || e.base);
      g.regions.add(e.regional);
      g.qs.add(e.q);
    });
    return map;
  }
  function bestName(g) {
    var best = g.label, n = -1;
    g.names.forEach(function (c, name) { if (c > n) { n = c; best = name; } });
    return best;
  }
  function variation(current, previous) {
    if (!previous) return null;
    return (current - previous) / previous * 100;
  }
  function varHtml(pct) {
    if (pct == null) return '<span class="pf-var flat">—</span>';
    var cls = pct > 0.05 ? 'up' : (pct < -0.05 ? 'down' : 'flat');
    var sign = pct > 0.05 ? '+' : '';
    return '<span class="pf-var ' + cls + '">' + sign + fmtPct(pct) + '</span>';
  }

  /* --------------------------------------------------------------- temas */
  function isLight() { return document.documentElement.classList.contains('theme-light'); }
  function tickColor() { return isLight() ? '#2b3552' : '#a3a3a3'; }
  function gridColor() { return isLight() ? 'rgba(11,18,38,.12)' : 'rgba(255,255,255,.10)'; }
  function legendColor() { return isLight() ? '#0b1226' : '#e8e8e8'; }

  function drawChart(id, cfg) {
    var el = $(id);
    if (!el) return;
    if (charts[id]) { charts[id].destroy(); delete charts[id]; }
    var opts = cfg.options || (cfg.options = {});
    opts.responsive = true;
    opts.maintainAspectRatio = false;
    opts.plugins = opts.plugins || {};
    opts.plugins.legend = opts.plugins.legend || { labels: { color: legendColor(), boxWidth: 12, boxHeight: 12, usePointStyle: true, font: { size: 11 } } };
    opts.plugins.tooltip = opts.plugins.tooltip || {};
    opts.plugins.tooltip.backgroundColor = isLight() ? 'rgba(255,255,255,.97)' : 'rgba(8,14,32,.95)';
    opts.plugins.tooltip.titleColor = isLight() ? '#0b1226' : '#fff';
    opts.plugins.tooltip.bodyColor = isLight() ? '#2b3552' : '#dfe6ff';
    opts.plugins.tooltip.borderColor = isLight() ? 'rgba(11,18,38,.15)' : 'rgba(255,255,255,.18)';
    opts.plugins.tooltip.borderWidth = 1;
    opts.plugins.tooltip.padding = 10;
    var valueLabelsPlugin = {
      id: 'pfVisibleValueLabels',
      afterDatasetsDraw: function (chart) {
        if (cfg.showValueLabels === false) return;
        var ctx = chart.ctx, horizontal = chart.options.indexAxis === 'y';
        ctx.save(); ctx.font = '600 10px Plus Jakarta Sans, sans-serif'; ctx.fillStyle = legendColor(); ctx.textBaseline = 'middle';
        chart.data.datasets.forEach(function (dataset, di) {
          var meta = chart.getDatasetMeta(di), isCount = /repeat|motorista.*s|pacote.*s/i.test(chart.canvas.id + ' ' + String(dataset.label || ''));
          meta.data.forEach(function (element, i) {
            var raw = dataset.data[i]; if (raw == null || raw === '' || !element || element.skip) return;
            var value = Number(raw); if (!isFinite(value)) return;
            var text = isCount ? fmtInt(value) : fmtBRL(value);
            if (circular) { var pos = element.tooltipPosition(); ctx.textAlign = 'center'; ctx.fillText(text, pos.x, pos.y); }
            else if (horizontal) { ctx.textAlign = 'left'; ctx.fillText(text, element.x + 5, element.y); }
            else { ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(text, element.x, element.y - 5); ctx.textBaseline = 'middle'; }
          });
        });
        ctx.restore();
      }
    };
    if (cfg.showValueLabels !== false) { cfg.plugins = Array.isArray(cfg.plugins) ? cfg.plugins.slice() : []; cfg.plugins.push(valueLabelsPlugin); }
    opts.layout = Object.assign({ padding: { left: 6, right: 8, top: 4, bottom: 2 } }, opts.layout || {});
    opts.layout.padding = Object.assign({ left: 6, right: 8, top: 18, bottom: 2 }, opts.layout.padding || {});
    opts.layout.padding.top = Math.max(Number(opts.layout.padding.top) || 0, 18);
    var circular = cfg.type === 'doughnut' || cfg.type === 'pie';
    if (circular) {
      /* rosca/pizza não têm eixos: qualquer escala desenharia réguas vazias */
      opts.scales = {};
    } else if (opts.indexAxis === 'y' || (cfg.options && cfg.options.indexAxis === 'y')) {
      opts.scales = opts.scales || {};
      opts.scales.x = Object.assign({ beginAtZero: true, grid: { color: gridColor(), drawBorder: false }, ticks: { color: tickColor(), font: { size: 10 }, callback: function (v) { return fmtShortBRL(v); } } }, opts.scales.x || {});
      opts.scales.y = Object.assign({ grid: { display: false }, ticks: { color: tickColor(), font: { size: 11 } } }, opts.scales.y || {});
    } else {
      opts.scales = opts.scales || {};
      opts.scales.x = Object.assign({ grid: { display: false }, ticks: { color: tickColor(), font: { size: 10 }, maxRotation: 0, autoSkip: false } }, opts.scales.x || {});
      opts.scales.y = Object.assign({ beginAtZero: true, grid: { color: gridColor(), drawBorder: false }, ticks: { color: tickColor(), font: { size: 10 }, callback: function (v) { return fmtShortBRL(v); } } }, opts.scales.y || {});
    }
    charts[id] = new Chart(el.getContext('2d'), cfg);
  }
  function destroyChart(id) { if (charts[id]) { charts[id].destroy(); delete charts[id]; } }

  /* ------------------------------------------------------- filtros (UI) */
  function fillSelect(el, options, value) {
    if (!el) return;
    el.innerHTML = options.map(function (o) { return '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>'; }).join('');
    if (value != null && options.some(function (o) { return o.value === value; })) el.value = value;
  }
  function renderFilterOptions() {
    var fromSel = $('pfFrom'), toSel = $('pfTo');
    var keyOpts = state.keys.map(function (k) { return { value: k, label: qLabel(k) }; });
    if (!keyOpts.length) keyOpts = [{ value: '', label: 'Nenhuma quinzena importada' }];
    fillSelect(fromSel, keyOpts, state.filters.from || state.keys[0] || '');
    fillSelect(toSel, keyOpts, state.filters.to || state.keys[state.keys.length - 1] || '');
    if (state.keys.length) {
      if (state.keys.indexOf(state.filters.from) < 0) state.filters.from = state.keys[0];
      if (state.keys.indexOf(state.filters.to) < 0) state.filters.to = state.keys[state.keys.length - 1];
      fromSel.value = state.filters.from;
      toSel.value = state.filters.to;
    }

    var regs = Array.from(new Set(state.entries.map(function (e) { return e.regional; })));
    regs.sort(function (a, b) { return REGIONALS.indexOf(a) - REGIONALS.indexOf(b); });
    fillSelect($('pfRegional'), [{ value: 'TODOS', label: 'Todas as regionais' }].concat(regs.map(function (r) {
      return { value: r, label: r + ' (' + REGIONAL_SHORT[r] + ')' };
    })), state.filters.regional);

    var bases = Array.from(new Set(state.entries.filter(function (e) {
      return state.filters.regional === 'TODOS' || e.regional === state.filters.regional;
    }).map(function (e) { return e.base; })));
    bases.sort();
    fillSelect($('pfBase'), [{ value: 'TODAS', label: 'Todas as bases' }].concat(bases.map(function (b) { return { value: b, label: b }; })), state.filters.base);
    if (state.filters.base !== 'TODAS' && bases.indexOf(state.filters.base) === -1) {
      state.filters.base = 'TODAS';
      $('pfBase').value = 'TODAS';
    }

    document.querySelectorAll('#pfTipoToggle .toggle-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tipo === state.filters.tipo);
    });
    document.querySelectorAll('#pfPresets .preset-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.preset === state.filters.preset);
    });
    $('pfSearch').value = state.filters.search;
  }
  function applyPreset(name) {
    if (!state.keys.length) return;
    state.filters.preset = name;
    var last = state.keys[state.keys.length - 1];
    if (name === 'tudo') {
      state.filters.from = state.keys[0];
      state.filters.to = last;
    } else if (name === 'ultima') {
      state.filters.from = last;
      state.filters.to = last;
    } else {
      var n = parseInt(name, 10) || 3;
      var p = qParts(last);
      var d = new Date(p.year, p.month - 1 - (n - 1), 1);
      var minMonth = d.getFullYear() + '-' + pad2(d.getMonth() + 1);
      var inWindow = state.keys.filter(function (k) { return k.slice(0, 7) >= minMonth; });
      state.filters.from = inWindow[0] || state.keys[0];
      state.filters.to = last;
    }
    $('pfFrom').value = state.filters.from;
    $('pfTo').value = state.filters.to;
    document.querySelectorAll('#pfPresets .preset-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.preset === name);
    });
  }

  /* ------------------------------------------------------------ visão geral */
  function renderGeral() {
    var list = filteredEntries();
    var originalList = originalEntries();
    var prev = previousEntries();
    var total = sumValue(list);
    var originalTotal = sumValue(originalList);
    var excludedValue = originalTotal - total;
    var prevTotal = sumValue(prev);
    var drivers = new Set(list.map(function (e) { return e.driverKey; }));
    var bases = new Set(list.map(function (e) { return e.base; }));
    var qs = activeKeys();

    var valueEl = $('pfKpiValor'), eye = $('pfToggleOriginalValue'), reasonEl = $('pfKpiValorReason');
    var showingSimulated = !!state.showSimulatedValue;
    valueEl.textContent = fmtBRL(showingSimulated ? total : originalTotal);
    if (eye) {
      eye.classList.toggle('is-simulated', showingSimulated);
      eye.setAttribute('aria-label', showingSimulated ? 'Voltar para o valor original da planilha' : 'Ver valor simulado');
      eye.title = showingSimulated ? 'Voltar para o valor original da planilha' : 'Ver valor simulado';
      eye.innerHTML = !showingSimulated ? '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5 0 8.5 4.5 9.5 7a15 15 0 0 1-2.8 4.3M6.3 6.3C4.4 7.7 3 10 2.5 12c1 2.5 4.5 7 9.5 7 1.3 0 2.5-.3 3.6-.8"/></svg>' : '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
    }
    var activeReason = excludedReasonText(activeKeys());
    if (reasonEl) {
      reasonEl.hidden = !(showingSimulated && excludedValue > 0.005 && activeReason);
      reasonEl.textContent = activeReason ? 'VALOR ABAIXO POR MOTIVO DE: IDs que se encontram na ' + activeReason + '.' : '';
    }
    $('pfKpiPacotes').textContent = fmtInt(list.length);
    $('pfKpiBases').textContent = fmtInt(bases.size);
    $('pfKpiMotoristas').textContent = fmtInt(drivers.size);
    $('pfKpiTicket').textContent = fmtBRL(list.length ? total / list.length : 0);

    var vVar = variation(total, prevTotal);
    $('pfKpiValorDelta').className = 'pf-delta ' + (vVar == null ? '' : (vVar > 0 ? 'up' : (vVar < 0 ? 'down' : '')));
    $('pfKpiValorDelta').innerHTML = vVar == null ? '<span class="pf-delta-lbl">sem período anterior</span>' :
      (vVar > 0 ? '▲ ' : (vVar < 0 ? '▼ ' : '')) + fmtPct(Math.abs(vVar)) + '<span class="pf-delta-lbl">vs período anterior</span>';

    var pVar = variation(list.length, prev.length);
    $('pfKpiPacotesDelta').className = 'pf-delta ' + (pVar == null ? '' : (pVar > 0 ? 'up' : (pVar < 0 ? 'down' : '')));
    $('pfKpiPacotesDelta').innerHTML = pVar == null ? '<span class="pf-delta-lbl">sem período anterior</span>' :
      (pVar > 0 ? '▲ ' : (pVar < 0 ? '▼ ' : '')) + fmtPct(Math.abs(pVar)) + '<span class="pf-delta-lbl">vs período anterior</span>';

    var byBase = groupBy(list, function (e) { return e.base; });
    var topBase = Array.from(byBase.values()).sort(function (a, b) { return b.value - a.value; })[0];
    $('pfKpiBasesFoot').textContent = topBase ? 'Maior: ' + topBase.key + ' · ' + fmtBRL(topBase.value) : '—';

    var byDriver = groupBy(list, function (e) { return e.driverKey; }, function (e) { return e.driver; });
    var topDriver = Array.from(byDriver.values()).sort(function (a, b) { return b.value - a.value; })[0];
    $('pfKpiMotoristasFoot').textContent = topDriver ? 'Maior: ' + bestName(topDriver) + ' · ' + fmtBRL(topDriver.value) : '—';
    $('pfKpiTicketFoot').textContent = 'Média por pacote no período';

    var svc = list.filter(function (e) { return e.tipo === 'SVC'; }).reduce(function (a, e) { return a + e.value; }, 0);
    var xpt = list.filter(function (e) { return e.tipo === 'XPT'; }).reduce(function (a, e) { return a + e.value; }, 0);
    var impCount = state.imports.filter(function (i) { return qs.indexOf(i.quinzena) > -1; }).length;
    $('pfHeroChips').innerHTML =
      '<span class="pf-chip">Quinzenas <b>' + qs.length + '</b></span>' +
      '<span class="pf-chip">Planilhas <b>' + impCount + '</b></span>' +
      '<span class="pf-chip">SVC <b>' + fmtBRL(svc) + '</b></span>' +
      '<span class="pf-chip">XPT <b>' + fmtBRL(xpt) + '</b></span>';

    var periodTxt = qs.length ? (qs.length === 1 ? qLabel(qs[0]) : qLabel(qs[0]) + ' até ' + qLabel(qs[qs.length - 1])) : 'Sem planilhas importadas.';
    var filterBits = [];
    if (state.filters.regional !== 'TODOS') filterBits.push(state.filters.regional);
    if (state.filters.base !== 'TODAS') filterBits.push('base ' + state.filters.base);
    if (state.filters.tipo !== 'TODOS') filterBits.push(state.filters.tipo);
    if (state.filters.search) filterBits.push('busca "' + state.filters.search + '"');
    $('pfPeriodLabel').innerHTML = esc(periodTxt) + (filterBits.length ? ' · <strong>' + esc(filterBits.join(' · ')) + '</strong>' : '') +
      ' · ' + fmtInt(list.length) + ' pacote(s) · ' + fmtBRL(total);

    /* gráfico por quinzena */
    var byQ = groupBy(list, function (e) { return e.q; });
    var qLabels = qs.map(qShort);
    var qValues = qs.map(function (k) { var g = byQ.get(k); return g ? g.value : 0; });
    drawChart('pfChartQuinzena', {
      type: 'bar',
      data: {
        labels: qLabels,
        datasets: [{
          label: 'Valor',
          data: qValues,
          backgroundColor: qValues.map(function (v, i) { return i === qValues.length - 1 ? '#a8de4a' : 'rgba(141,198,63,.55)'; }),
          borderColor: '#8dc63f',
          borderWidth: 1,
          borderRadius: 6,
          maxBarThickness: 84
        }]
      },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.y); } } } } }
    });

    /* gráfico regional */
    var byReg = groupBy(list, function (e) { return e.regional; });
    var regArr = Array.from(byReg.values()).sort(function (a, b) { return b.value - a.value; });
    drawChart('pfChartRegional', {
      type: 'doughnut',
      data: {
        labels: regArr.map(function (g) { return g.key; }),
        datasets: [{
          data: regArr.map(function (g) { return g.value; }),
          backgroundColor: regArr.map(function (g) { return REGIONAL_COLORS[g.key] || '#8a8a8a'; }),
          borderColor: isLight() ? '#fff' : '#0b0b0b',
          borderWidth: 2
        }]
      },
      options: {
        cutout: '58%',
        plugins: {
          legend: { position: 'right', labels: { color: legendColor(), boxWidth: 12, usePointStyle: true, font: { size: 11 } } },
          tooltip: { callbacks: { label: function (c) { return c.label + ': ' + fmtBRL(c.parsed) + ' (' + fmtPct(total ? c.parsed / total * 100 : 0) + ')'; } } }
        }
      }
    });

    /* bases */
    var baseArr = Array.from(byBase.values()).sort(function (a, b) { return b.value - a.value; }).slice(0, 10);
    drawChart('pfChartBases', {
      type: 'bar',
      data: {
        labels: baseArr.map(function (g) { return g.key; }),
        datasets: [{ label: 'Valor', data: baseArr.map(function (g) { return g.value; }), backgroundColor: 'rgba(141,198,63,.75)', borderColor: '#8dc63f', borderWidth: 1, borderRadius: 5 }]
      },
      options: { indexAxis: 'y', onClick: function (ev, elements) {
        if (!elements.length) return;
        var target = baseArr[elements[0].index];
        if (!target) return;
        state.baseDetail = target.key;
        setPage('regionais');
        setTimeout(function () { $('pfBaseDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 0);
      }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.x); }, afterLabel: function () { return 'Clique para ver os pacotes'; } } } } }
    });

    /* motoristas */
    var drvArr = Array.from(byDriver.values()).sort(function (a, b) { return b.value - a.value; }).slice(0, 10);
    drawChart('pfChartMotoristas', {
      type: 'bar',
      data: {
        labels: drvArr.map(function (g) { return bestName(g); }),
        datasets: [{ label: 'Valor', data: drvArr.map(function (g) { return g.value; }), backgroundColor: 'rgba(255,152,0,.75)', borderColor: '#ff9800', borderWidth: 1, borderRadius: 5 }]
      },
      options: {
        indexAxis: 'y',
        onClick: function (ev, elements) {
          if (!elements.length) return;
          var target = drvArr[elements[0].index];
          if (!target) return;
          state.driverDetail = target.key;
          setPage('motoristas');
          setTimeout(function () { $('pfDriverDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 0);
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.x); }, afterLabel: function (c) { var g = drvArr[c.dataIndex]; return g ? g.count + ' pacote(s) · ' + g.bases.size + ' base(s) · clique para ver os IDs' : ''; } } }
        }
      }
    });

    /* tabela por quinzena */
    var body = $('pfQuinzenaBody');
    if (!qs.length) {
      body.innerHTML = '<tr class="pf-empty-row"><td colspan="8">Nenhuma quinzena no período.</td></tr>';
    } else {
      body.innerHTML = qs.map(function (k, i) {
        var g = byQ.get(k) || { value: 0, count: 0, bases: new Set(), drivers: new Set(), qs: new Set() };
        var sub = list.filter(function (e) { return e.q === k; });
        var svcQ = sub.filter(function (e) { return e.tipo === 'SVC'; }).reduce(function (a, e) { return a + e.value; }, 0);
        var xptQ = sub.filter(function (e) { return e.tipo === 'XPT'; }).reduce(function (a, e) { return a + e.value; }, 0);
        var prevKey = i > 0 ? qs[i - 1] : null;
        var prevG = prevKey ? byQ.get(prevKey) : null;
        var v = prevG && prevG.value ? variation(g.value, prevG.value) : null;
        return '<tr><td><strong>' + esc(qLabel(k)) + '</strong></td>' +
          '<td class="num valor">' + fmtBRL(g.value) + '</td>' +
          '<td class="num">' + fmtInt(g.count) + '</td>' +
          '<td class="num">' + fmtInt(g.bases.size) + '</td>' +
          '<td class="num">' + fmtInt(g.drivers.size) + '</td>' +
          '<td class="num">' + fmtBRL(svcQ) + '</td>' +
          '<td class="num">' + fmtBRL(xptQ) + '</td>' +
          '<td class="num">' + varHtml(v) + '</td></tr>';
      }).join('');
    }
  }

  /* --------------------------------------------------- regionais e bases */
  function renderRegionais() {
    var list = filteredEntries();
    var prev = previousEntries();
    var total = sumValue(list);
    var qs = activeKeys();

    var byReg = groupBy(list, function (e) { return e.regional; });
    var prevReg = groupBy(prev, function (e) { return e.regional; });
    var regArr = Array.from(byReg.values()).sort(function (a, b) { return b.value - a.value; });

    /* barras */
    drawChart('pfChartRegionaisBar', {
      type: 'bar',
      data: {
        labels: regArr.map(function (g) { return REGIONAL_SHORT[g.key] || g.key; }),
        datasets: [{ label: 'Valor', data: regArr.map(function (g) { return g.value; }), backgroundColor: regArr.map(function (g) { return REGIONAL_COLORS[g.key] || '#8a8a8a'; }), borderRadius: 6, maxBarThickness: 52 }]
      },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.y) + ' (' + fmtPct(total ? c.parsed.y / total * 100 : 0) + ')'; } } } } }
    });

    /* linhas por quinzena */
    var colors = {};
    regArr.forEach(function (g, i) { colors[g.key] = REGIONAL_COLORS[g.key] || PALETTE[i % PALETTE.length]; });
    var datasets = regArr.map(function (g) {
      var series = qs.map(function (k) {
        return list.filter(function (e) { return e.q === k && e.regional === g.key; }).reduce(function (a, e) { return a + e.value; }, 0);
      });
      return { label: REGIONAL_SHORT[g.key] || g.key, data: series, borderColor: colors[g.key], backgroundColor: colors[g.key], tension: .32, borderWidth: 2, pointRadius: 2.5, fill: false };
    });
    drawChart('pfChartRegionaisLine', {
      type: 'line',
      data: { labels: qs.map(qShort), datasets: datasets },
      options: { plugins: { tooltip: { mode: 'index', intersect: false, callbacks: { label: function (c) { return c.dataset.label + ': ' + fmtBRL(c.parsed.y); } } } } }
    });

    /* tabela regionais */
    var regBody = $('pfRegionaisBody');
    if (!regArr.length) {
      regBody.innerHTML = '<tr class="pf-empty-row"><td colspan="9">Nenhum dado no período selecionado.</td></tr>';
    } else {
      regBody.innerHTML = regArr.map(function (g, i) {
        var pg = prevReg.get(g.key);
        var v = pg && pg.value ? variation(g.value, pg.value) : null;
        var pct = total ? g.value / total * 100 : 0;
        return '<tr class="clickable" data-regional="' + esc(g.key) + '">' +
          '<td><span class="pf-pos">' + (i + 1) + '</span></td>' +
          '<td><strong>' + esc(g.key) + '</strong></td>' +
          '<td class="num valor">' + fmtBRL(g.value) + '</td>' +
          '<td class="num">' + fmtPct(pct) + '<span class="pf-bar" style="margin-top:5px"><i style="width:' + Math.min(100, pct).toFixed(1) + '%;background:' + (REGIONAL_COLORS[g.key] || '#8dc63f') + '"></i></span></td>' +
          '<td class="num">' + fmtInt(g.count) + '</td>' +
          '<td class="num">' + fmtInt(g.bases.size) + '</td>' +
          '<td class="num">' + fmtInt(g.drivers.size) + '</td>' +
          '<td class="num">' + fmtBRL(g.count ? g.value / g.count : 0) + '</td>' +
          '<td class="num">' + varHtml(v) + '</td></tr>';
      }).join('');
    }

    /* bases */
    var byBase = groupBy(list, function (e) { return e.base; });
    var prevBase = groupBy(prev, function (e) { return e.base; });
    var baseArr = Array.from(byBase.values()).sort(function (a, b) { return b.value - a.value; });
    $('pfBasesCount').textContent = fmtInt(baseArr.length) + ' base(s)';
    var baseBody = $('pfBasesBody');
    if (!baseArr.length) {
      baseBody.innerHTML = '<tr class="pf-empty-row"><td colspan="10">Nenhuma base no período selecionado.</td></tr>';
    } else {
      baseBody.innerHTML = baseArr.map(function (g, i) {
        var pb = prevBase.get(g.key);
        var v = pb && pb.value ? variation(g.value, pb.value) : null;
        var pct = total ? g.value / total * 100 : 0;
        var tipos = Array.from(new Set(list.filter(function (e) { return e.base === g.key; }).map(function (e) { return e.tipo; })));
        var tipoHtml = tipos.map(function (t) { return '<span class="tag ' + (t === 'SVC' ? 'svc' : (t === 'XPT' ? 'xpt' : '')) + '">' + esc(t) + '</span>'; }).join(' ');
        var sel = state.baseDetail === g.key ? ' selected' : '';
        return '<tr class="clickable' + sel + '" data-base="' + esc(g.key) + '">' +
          '<td><span class="pf-pos">' + (i + 1) + '</span></td>' +
          '<td><strong>' + esc(g.key) + '</strong></td>' +
          '<td class="dim">' + esc(Array.from(g.regions).join(', ')) + '</td>' +
          '<td>' + tipoHtml + '</td>' +
          '<td class="num valor">' + fmtBRL(g.value) + '</td>' +
          '<td class="num">' + fmtPct(pct) + '</td>' +
          '<td class="num">' + fmtInt(g.count) + '</td>' +
          '<td class="num">' + fmtInt(g.drivers.size) + '</td>' +
          '<td class="num">' + fmtInt(g.qs.size) + '</td>' +
          '<td class="num">' + varHtml(v) + '</td></tr>';
      }).join('');
    }
    renderBaseDetail();
  }

  function renderBaseDetail() {
    var box = $('pfBaseDetail');
    var base = state.baseDetail;
    if (!base) { box.hidden = true; destroyChart('pfChartBaseEvolucao'); return; }
    var list = filteredEntries().filter(function (e) { return e.base === base; });
    if (!list.length) { box.hidden = true; return; }
    box.hidden = false;
    var qs = activeKeys();
    var total = sumValue(list);
    $('pfBaseDetailTitle').textContent = 'Base ' + base;
    $('pfBaseDetailSub').textContent = fmtBRL(total) + ' · ' + fmtInt(list.length) + ' pacote(s) · ' + Array.from(new Set(list.map(function (e) { return e.regional; }))).join(', ');
    drawChart('pfChartBaseEvolucao', {
      type: 'bar',
      data: {
        labels: qs.map(qShort),
        datasets: [{
          label: 'Valor',
          data: qs.map(function (k) { return list.filter(function (e) { return e.q === k; }).reduce(function (a, e) { return a + e.value; }, 0); }),
          backgroundColor: 'rgba(141,198,63,.7)', borderColor: '#8dc63f', borderWidth: 1, borderRadius: 5
        }]
      },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.y); } } } } }
    });
    var byDriver = groupBy(list, function (e) { return e.driverKey; }, function (e) { return e.driver; });
    var drv = Array.from(byDriver.values()).sort(function (a, b) { return b.value - a.value; }).slice(0, 25);
    $('pfBaseDetailDrivers').innerHTML = drv.length ? drv.map(function (g) {
      return '<tr><td><strong>' + esc(bestName(g)) + '</strong></td><td class="num valor">' + fmtBRL(g.value) + '</td><td class="num">' + fmtInt(g.count) + '</td><td class="num">' + fmtInt(g.qs.size) + '</td></tr>';
    }).join('') : '<tr class="pf-empty-row"><td colspan="4">Sem motoristas.</td></tr>';
    var packageRows = list.slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); }).slice(0, 200);
    $('pfBaseDetailRows').innerHTML = packageRows.length ? packageRows.map(function (e) {
      var number = e.packageNumber || e.pkg || '';
      var link = logisticUrl(number);
      var packageCell = '<strong>' + esc(e.packageName || '—') + '</strong><br><span class="dim">ID do pacote: ' + esc(number || '—') + '</span>' + (link ? '<br><a class="pf-logistic-link" href="' + link + '" target="_blank" rel="noopener" title="Abrir este pacote no Info Logistic">INFO LOGISTIC ↗</a>' : '');
      return '<tr><td class="dim">' + esc(qShort(e.q)) + '</td><td>' + packageCell + '</td><td>' + esc(e.driver || 'NÃO INFORMADO') + '</td><td class="pf-description">' + esc(e.description || '—') + '</td><td class="dim">' + esc(e.route || '—') + '</td><td class="dim">' + esc(dateBR(e.date)) + '</td><td class="num valor">' + fmtBRL(e.value) + '</td></tr>';
    }).join('') : '<tr class="pf-empty-row"><td colspan="7">Nenhum pacote encontrado.</td></tr>';
  }

  /* ------------------------------------------------------------ motoristas */
  function renderMotoristas() {
    var list = filteredEntries();
    var qs = activeKeys();
    var min = state.driverMin;
    var byDriver = groupBy(list, function (e) { return e.driverKey; }, function (e) { return e.driver; });
    var arr = Array.from(byDriver.values()).filter(function (g) {
      if (g.value < min) return false;
      return true;
    });
    arr.sort(function (a, b) {
      if (state.driverSort === 'pacotes') return b.count - a.count;
      if (state.driverSort === 'quinzenas') return (b.qs.size - a.qs.size) || (b.value - a.value);
      return b.value - a.value;
    });
    var total = sumValue(list);
    var topN = parseInt(state.driverTop, 10);
    var shown = topN > 0 ? arr.slice(0, topN) : arr;
    $('pfDriversCount').textContent = fmtInt(arr.length) + ' motorista(s)' + (topN > 0 && arr.length > topN ? ' · top ' + topN : '');

    var body = $('pfDriversBody');
    if (!shown.length) {
      body.innerHTML = '<tr class="pf-empty-row"><td colspan="8">Nenhum motorista com esses filtros.</td></tr>';
    } else {
      body.innerHTML = shown.map(function (g, i) {
        var lastQ = Array.from(g.qs).sort().pop();
        var sel = state.driverDetail === g.key ? ' selected' : '';
        return '<tr class="clickable' + sel + '" data-driver="' + esc(g.key) + '">' +
          '<td><span class="pf-pos">' + (i + 1) + '</span></td>' +
          '<td><strong>' + esc(bestName(g)) + '</strong></td>' +
          '<td class="num valor">' + fmtBRL(g.value) + '</td>' +
          '<td class="num">' + fmtInt(g.count) + '</td>' +
          '<td class="dim">' + esc(Array.from(g.bases).join(', ')) + '</td>' +
          '<td class="num">' + fmtInt(g.qs.size) + '</td>' +
          '<td class="dim">' + esc(lastQ ? qShort(lastQ) : '—') + '</td>' +
          '<td class="num">' + fmtBRL(g.count ? g.value / g.count : 0) + '</td></tr>';
      }).join('');
    }

    /* gráfico top 15 */
    var top = arr.slice(0, 15);
    drawChart('pfChartDriversTop', {
      type: 'bar',
      data: {
        labels: top.map(function (g) { return bestName(g); }),
        datasets: [{ label: 'Valor', data: top.map(function (g) { return g.value; }), backgroundColor: 'rgba(255,82,82,.72)', borderColor: '#ff5252', borderWidth: 1, borderRadius: 5 }]
      },
      options: {
        indexAxis: 'y',
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.x); }, afterLabel: function (c) { var g = top[c.dataIndex]; return g ? g.count + ' pacote(s) · ' + g.qs.size + ' quinzena(s)' : ''; } } }
        }
      }
    });

    /* resumo simples de pacotes por motorista; a antiga reincidência não é usada como filtro */
    var buckets = { '1 pacote': 0, '2–5 pacotes': 0, '6–10 pacotes': 0, '11+ pacotes': 0 };
    arr.forEach(function (g) { if (g.count === 1) buckets['1 pacote']++; else if (g.count <= 5) buckets['2–5 pacotes']++; else if (g.count <= 10) buckets['6–10 pacotes']++; else buckets['11+ pacotes']++; });
    drawChart('pfChartDriversRepeat', {
      type: 'bar',
      data: {
        labels: Object.keys(buckets),
        datasets: [{ label: 'Motoristas', data: Object.values(buckets), backgroundColor: ['rgba(141,198,63,.45)', 'rgba(255,215,0,.65)', 'rgba(255,152,0,.7)', 'rgba(255,82,82,.75)'], borderRadius: 6, maxBarThickness: 54 }]
      },
      options: {
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return c.parsed.y + ' motorista(s)'; } } } },
        scales: { y: { beginAtZero: true, grid: { color: gridColor() }, ticks: { color: tickColor(), precision: 0 } }, x: { grid: { display: false }, ticks: { color: tickColor() } } }
      }
    });
    renderDriverDetail(total);
  }

  function renderDriverDetail() {
    var box = $('pfDriverDetail');
    var key = state.driverDetail;
    if (!key) { box.hidden = true; destroyChart('pfChartDriverEvolucao'); return; }
    var list = filteredEntries().filter(function (e) { return e.driverKey === key; });
    if (!list.length) { box.hidden = true; return; }
    box.hidden = false;
    var name = list[0].driver;
    var total = sumValue(list);
    var qs = activeKeys();
    var byQ = groupBy(list, function (e) { return e.q; });
    $('pfDriverDetailTitle').textContent = name;
    $('pfDriverDetailSub').textContent = fmtBRL(total) + ' · ' + fmtInt(list.length) + ' pacote(s) · Base(s): ' +
      Array.from(new Set(list.map(function (e) { return e.baseName || e.base; }))).join(', ') + ' · ' + byQ.size + ' quinzena(s)';

    drawChart('pfChartDriverEvolucao', {
      type: 'line',
      data: {
        labels: qs.map(qShort),
        datasets: [{
          label: 'Valor',
          data: qs.map(function (k) { var g = byQ.get(k); return g ? g.value : 0; }),
          borderColor: '#ff9800', backgroundColor: 'rgba(255,152,0,.18)', fill: true, tension: .3, borderWidth: 2, pointRadius: 3
        }]
      },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.y); } } } } }
    });

    var byBase = groupBy(list, function (e) { return e.baseName || e.base; });
    var bases = Array.from(byBase.values()).sort(function (a, b) { return b.value - a.value; });
    $('pfDriverDetailBases').innerHTML = bases.map(function (g) {
      return '<tr><td><strong>' + esc(g.key) + '</strong></td><td class="num valor">' + fmtBRL(g.value) + '</td><td class="num">' + fmtInt(g.count) + '</td><td class="num">' + fmtInt(g.qs.size) + '</td></tr>';
    }).join('');

    var rows = list.slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); }).slice(0, 200);
    $('pfDriverDetailRows').innerHTML = rows.map(function (e) {
      var number = e.packageNumber || e.pkg || '';
      var link = logisticUrl(number);
      var packageCell = '<strong>' + esc(e.packageName || '—') + '</strong><br><span class="dim">ID do pacote: ' + esc(number || '—') + '</span>' + (link ? '<br><a class="pf-logistic-link" href="' + link + '" target="_blank" rel="noopener" title="Abrir este pacote no Info Logistic">INFO LOGISTIC ↗</a>' : '');
      return '<tr><td class="dim">' + esc(qShort(e.q)) + '</td><td>' + packageCell + '</td><td>' + esc(e.baseName || e.base) + '</td><td class="pf-description">' + esc(e.description || '—') + '</td><td class="dim">' + esc(e.route || '—') + '</td><td class="dim">' + esc(dateBR(e.date)) + '</td><td class="num valor">' + fmtBRL(e.value) + '</td></tr>';
    }).join('');
  }

  /* ------------------------------------------------------- evolução tempo */
  function renderTempo() {
    var list = filteredEntries();
    var qs = activeKeys();
    var byQ = state.tempoAgrup === 'mes';
    var periods = byQ ? Array.from(new Set(qs.map(function (k) { return k.slice(0, 7); }))).sort() : qs;
    var labels = byQ ? periods.map(monthLabel) : periods.map(qShort);
    var metric = state.tempoMetrica;
    var valueOf = function (sub) { return metric === 'valor' ? sumValue(sub) : sub.length; };
    var fmtVal = metric === 'valor' ? fmtBRL : fmtInt;

    $('pfTempoTitle').textContent = (metric === 'valor' ? 'Evolução do valor' : 'Evolução dos pacotes') + ' por ' + (byQ ? 'mês' : 'quinzena');

    function seriesFor(filterFn) {
      return periods.map(function (p) {
        var sub = list.filter(function (e) {
          var k = byQ ? e.q.slice(0, 7) : e.q;
          return k === p && filterFn(e);
        });
        return valueOf(sub);
      });
    }

    var datasets = [];
    if (state.tempoModo === 'regional' || state.tempoModo === 'base') {
      var groups = state.tempoModo === 'regional'
        ? Array.from(new Set(list.map(function (e) { return e.regional; }))).sort(function (a, b) { return REGIONALS.indexOf(a) - REGIONALS.indexOf(b); })
        : Array.from(groupBy(list, function (e) { return e.base; }).values()).sort(function (a, b) { return b.value - a.value; }).slice(0, 8).map(function (g) { return g.key; });
      datasets = groups.map(function (r, i) {
        return {
          label: state.tempoModo === 'regional' ? (REGIONAL_SHORT[r] || r) : (r || 'SEM BASE'),
          data: seriesFor(function (e) { return state.tempoModo === 'regional' ? e.regional === r : e.base === r; }),
          borderColor: state.tempoModo === 'regional' ? (REGIONAL_COLORS[r] || PALETTE[i % PALETTE.length]) : PALETTE[i % PALETTE.length],
          backgroundColor: state.tempoModo === 'regional' ? (REGIONAL_COLORS[r] || PALETTE[i % PALETTE.length]) : PALETTE[i % PALETTE.length],
          tension: .32, borderWidth: 2, pointRadius: 2.5, fill: false
        };
      });
    } else {
      var data = seriesFor(function () { return true; });
      if (state.tempoAcumulado) {
        var acc = 0;
        data = data.map(function (v) { acc += v; return acc; });
      }
      datasets = [{
        label: metric === 'valor' ? 'Valor' : 'Pacotes',
        data: data,
        borderColor: '#8dc63f',
        backgroundColor: 'rgba(141,198,63,.20)',
        fill: true, tension: .3, borderWidth: 2.5, pointRadius: 3
      }];
    }
    if (state.tempoAcumulado && state.tempoModo === 'regional') {
      datasets = datasets.map(function (d) {
        var acc = 0;
        return Object.assign({}, d, { data: d.data.map(function (v) { acc += v; return acc; }), fill: false });
      });
    }

    var valueLabels = {
      id: 'pfTempoValueLabels',
      afterDatasetsDraw: function (chart) {
        if (chart.data.datasets.length !== 1 || metric !== 'valor') return;
        var ctx = chart.ctx, meta = chart.getDatasetMeta(0), data = chart.data.datasets[0].data;
        ctx.save(); ctx.font = '600 10px Plus Jakarta Sans, sans-serif'; ctx.fillStyle = legendColor(); ctx.textAlign = 'center';
        meta.data.forEach(function (point, i) { if (data[i] == null) return; ctx.fillText(fmtShortBRL(data[i]), point.x, point.y - 9); });
        ctx.restore();
      }
    };
    drawChart('pfChartTempo', {
      type: 'line',
      data: { labels: labels, datasets: datasets },
      options: {
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: state.tempoModo !== 'total', position: 'top', align: 'end', labels: { color: legendColor(), boxWidth: 12, usePointStyle: true, font: { size: 11 } } },
          tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + fmtVal(c.parsed.y); } } }
        },
        scales: metric === 'valor'
          ? { y: { beginAtZero: true, grid: { color: gridColor() }, ticks: { color: tickColor(), callback: function (v) { return fmtShortBRL(v); } } }, x: { grid: { display: false }, ticks: { color: tickColor() } } }
          : { y: { beginAtZero: true, grid: { color: gridColor() }, ticks: { color: tickColor(), precision: 0 } }, x: { grid: { display: false }, ticks: { color: tickColor() } } }
      }
    });

    /* top bases e motoristas no período */
    var byBase = groupBy(list, function (e) { return e.base; });
    var bases = Array.from(byBase.values()).sort(function (a, b) { return b.value - a.value; }).slice(0, 5);
    drawChart('pfChartTempoBases', {
      type: 'bar',
      data: { labels: bases.map(function (g) { return g.key; }), datasets: [{ label: 'Valor', data: bases.map(function (g) { return g.value; }), backgroundColor: 'rgba(141,198,63,.7)', borderRadius: 5 }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.x); } } } } }
    });
    var byDriver = groupBy(list, function (e) { return e.driverKey; }, function (e) { return e.driver; });
    var drivers = Array.from(byDriver.values()).sort(function (a, b) { return b.value - a.value; }).slice(0, 5);
    drawChart('pfChartTempoDrivers', {
      type: 'bar',
      data: { labels: drivers.map(function (g) { return bestName(g); }), datasets: [{ label: 'Valor', data: drivers.map(function (g) { return g.value; }), backgroundColor: 'rgba(255,152,0,.7)', borderRadius: 5 }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return fmtBRL(c.parsed.x); } } } } }
    });

    /* tabela comparativa */
    var body = $('pfTempoBody');
    if (!periods.length) {
      body.innerHTML = '<tr class="pf-empty-row"><td colspan="7">Nenhum período no intervalo selecionado.</td></tr>';
      return;
    }
    body.innerHTML = periods.map(function (p, i) {
      var sub = list.filter(function (e) { return (byQ ? e.q.slice(0, 7) : e.q) === p; });
      var val = sumValue(sub);
      var prevSub = i > 0 ? list.filter(function (e) { return (byQ ? e.q.slice(0, 7) : e.q) === periods[i - 1]; }) : null;
      var v = prevSub && sumValue(prevSub) ? variation(val, sumValue(prevSub)) : null;
      return '<tr><td><strong>' + esc(byQ ? monthLabel(p) : qLabel(p)) + '</strong></td>' +
        '<td class="num valor">' + fmtBRL(val) + '</td>' +
        '<td class="num">' + fmtInt(sub.length) + '</td>' +
        '<td class="num">' + fmtInt(new Set(sub.map(function (e) { return e.base; })).size) + '</td>' +
        '<td class="num">' + fmtInt(new Set(sub.map(function (e) { return e.driverKey; })).size) + '</td>' +
        '<td class="num">' + fmtBRL(sub.length ? val / sub.length : 0) + '</td>' +
        '<td class="num">' + varHtml(v) + '</td></tr>';
    }).join('');
  }

  /* -------------------------------------------------------------- importar */
  function renderImportar() {
    var body = $('pfImportsBody');
    renderDriverImportStatus();
    var imports = state.imports.slice().sort(function (a, b) {
      return (b.quinzena || '').localeCompare(a.quinzena || '') || String(b.importedAt).localeCompare(String(a.importedAt));
    });
    $('pfImportsCount').textContent = fmtInt(imports.length) + ' planilha(s)';
    $('pfImportsEmpty').style.display = imports.length ? 'none' : 'block';
    body.innerHTML = imports.map(function (imp) {
      var p = qParts(imp.quinzena);
      var monthVal = imp.quinzena ? imp.quinzena.slice(0, 7) : '';
      return '<tr data-imp="' + esc(imp.id) + '">' +
        '<td><div class="pf-imp-q">' +
        '<select data-imp-q="' + esc(imp.id) + '" aria-label="Quinzena da planilha ' + esc(imp.fileName) + '">' +
        '<option value="1"' + (p.q === 1 ? ' selected' : '') + '>1ª</option>' +
        '<option value="2"' + (p.q === 2 ? ' selected' : '') + '>2ª</option>' +
        '</select>' +
        '<input type="month" data-imp-m="' + esc(imp.id) + '" value="' + esc(monthVal) + '" aria-label="Mês e ano da planilha ' + esc(imp.fileName) + '">' +
        '</div><div class="pf-mini-help" style="margin:4px 0 0">' + esc(imp.quinzena ? qLabel(imp.quinzena) : 'Quinzena não definida') + '</div></td>' +
        '<td><strong>' + esc(imp.fileName) + '</strong></td>' +
        '<td class="dim">' + esc(imp.sheetName) + '</td>' +
        '<td class="num">' + fmtInt(imp.rows.length) + '</td>' +
        '<td class="num valor">' + fmtBRL(imp.total) + '</td>' +
        '<td class="dim">' + esc(new Date(imp.importedAt).toLocaleString('pt-BR')) + '</td>' +
        '<td><button type="button" class="del-btn" data-imp-del="' + esc(imp.id) + '" title="Excluir esta planilha" aria-label="Excluir ' + esc(imp.fileName) + '"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false" style="width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.9"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg></button></td>' +
        '</tr>';
    }).join('');

    /* resumo por quinzena */
    var byQ = new Map();
    state.imports.forEach(function (imp) {
      if (!imp.quinzena) return;
      var g = byQ.get(imp.quinzena) || { files: 0, count: 0, value: 0, svc: 0, xpt: 0 };
      g.files += 1;
      (imp.rows || []).forEach(function (r) {
        var v = Number(r[4]) || 0;
        var base = normBase(r[0]);
        var tipo = tipoFromBase(base, r[1]);
        g.count += 1; g.value += v;
        if (tipo === 'SVC') g.svc += v; else if (tipo === 'XPT') g.xpt += v;
      });
      byQ.set(imp.quinzena, g);
    });
    var keys = sortKeys(Array.from(byQ.keys()));
    $('pfQuinzenaResumoBody').innerHTML = keys.length ? keys.map(function (k) {
      var g = byQ.get(k);
      return '<tr><td><strong>' + esc(qLabel(k)) + '</strong></td><td class="num">' + fmtInt(g.files) + '</td><td class="num">' + fmtInt(g.count) + '</td><td class="num valor">' + fmtBRL(g.value) + '</td><td class="num">' + fmtBRL(g.svc) + '</td><td class="num">' + fmtBRL(g.xpt) + '</td></tr>';
    }).join('') : '<tr class="pf-empty-row"><td colspan="6">Nenhuma quinzena salva.</td></tr>';

    var bytes = 0;
    try { bytes = (localStorage.getItem(LS_KEY) || '').length; } catch (e) { }
    var totalRows = state.imports.reduce(function (a, i) { return a + i.rows.length; }, 0);
    $('pfStorageInfo').innerHTML = state.imports.length
      ? '<strong>' + fmtInt(state.imports.length) + '</strong> planilha(s) · <strong>' + fmtInt(totalRows) + '</strong> pacote(s) · <strong>' + (bytes / 1024).toFixed(0) + ' KB</strong> salvos neste navegador.<br>Os dados ficam apenas no seu computador (localStorage) e não são enviados para nenhum servidor.'
      : 'Nenhuma planilha salva neste navegador.';
  }

  /* ----------------------------------------------------------------- parse */
  function findLostSheet(wb) {
    var names = wb.SheetNames || [];
    var n = names.find(function (x) { return /lost\s*_?\s*pack/i.test(x); });
    if (!n) n = names.find(function (x) { return /^\s*lost\s*$/i.test(x); });
    if (!n) n = names.find(function (x) { return /lost/i.test(x); });
    if (!n) n = names.find(function (x) { return /perdid/i.test(x) && /pack/i.test(x); });
    return n || null;
  }
  function detectQuinzenaInfo(sheetNames, fileName, rows) {
    var sheetText = (sheetNames || []).join(' | ');
    var nameText = fileName || '';
    var info = { year: 0, month: 0, q: 0 };

    [sheetText, nameText].forEach(function (txt) {
      if (!txt) return;
      if (!info.q) info.q = quinzenaFromText(txt);
      if (!info.month) info.month = monthFromText(txt);
      if (!info.year) { var m = txt.match(/(20\d{2})/); if (m) info.year = +m[1]; }
    });
    if (!info.year) { var m2 = nameText.match(/(20\d{2})/); if (m2) info.year = +m2[1]; }

    if (!info.month || !info.year) {
      var counts = new Map();
      rows.forEach(function (r) {
        var d = r[5];
        if (!d) return;
        var k = d.slice(0, 7);
        counts.set(k, (counts.get(k) || 0) + 1);
      });
      var best = Array.from(counts.entries()).sort(function (a, b) { return b[1] - a[1]; })[0];
      if (best) {
        var y = +best[0].slice(0, 4), mo = +best[0].slice(5, 7);
        if (!info.year) info.year = y;
        if (!info.month) info.month = mo;
      }
    }
    info.explicitQ = !!info.q;
    if (!info.q) info.q = 1;
    if (!info.year) info.year = new Date().getFullYear();
    if (!info.month) info.month = new Date().getMonth() + 1;
    return info;
  }

  function parseWorkbook(wb, fileName) {
    var sheetName = findLostSheet(wb);
    if (!sheetName) {
      throw new Error('Aba "Lost pack" não encontrada. Abas no arquivo: ' + (wb.SheetNames || []).join(', '));
    }
    var ws = wb.Sheets[sheetName];
    var rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: false });
    if (!rows.length) throw new Error('A aba "' + sheetName + '" está vazia.');

    var hIdx = -1;
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var cells = (rows[i] || []).map(function (c) { return normKey(c); });
      var hasBase = cells.some(function (c) { return c === 'bases' || c === 'base' || c === 'operacao' || c === 'operacao'; });
      var hasDesc = cells.some(function (c) { return c.indexOf('descri') === 0; });
      if (hasBase && hasDesc) { hIdx = i; break; }
    }
    if (hIdx < 0) throw new Error('Não encontrei o cabeçalho (Bases / Descrição) na aba "' + sheetName + '".');

    var idx = {};
    (rows[hIdx] || []).forEach(function (h, col) {
      var k = normKey(h);
      if (!k) return;
      if (/^bases?$/.test(k) || k === 'operacao' || k === 'operacao') { if (idx.base == null) idx.base = col; }
      else if (k === 'tipo' && idx.tipo == null) idx.tipo = col;
      else if (k.indexOf('descri') === 0 && idx.desc == null) idx.desc = col;
      else if ((k.indexOf('id da rota') === 0 || k === 'id rota' || k === 'rota') && idx.route == null) idx.route = col;
      else if ((k.indexOf('data de inicio') === 0 || k === 'data inicio' || k === 'inicio') && idx.start == null) idx.start = col;
      else if ((k.indexOf('data de termino') === 0 || k === 'data termino' || k === 'termino') && idx.end == null) idx.end = col;
      else if (k === 'placa' && idx.plate == null) idx.plate = col;
      else if (k.indexOf('motorista') === 0 && idx.driver == null) idx.driver = col;
      else if ((k.indexOf('quantidade') === 0 || k === 'qtd') && idx.qty == null) idx.qty = col;
      else if ((k.indexOf('preco unitario') === 0 || k === 'preco' || k === 'valor unitario') && idx.unit == null) idx.unit = col;
      else if (k === 'total' && idx.total == null) idx.total = col;
    });
    if (idx.desc == null && idx.base == null) throw new Error('Colunas essenciais não encontradas na aba "' + sheetName + '".');

    var out = [];
    for (var r = hIdx + 1; r < rows.length; r++) {
      var row = rows[r] || [];
      var desc = String(idx.desc != null && row[idx.desc] != null ? row[idx.desc] : '').trim();
      var baseRaw = idx.base != null ? row[idx.base] : '';
      var tipoRaw = idx.tipo != null ? row[idx.tipo] : '';
      if (!desc && !baseRaw) continue;
      if (/^total/i.test(normKey(desc))) continue;

      var qty = idx.qty != null ? toNumber(row[idx.qty]) : 1;
      if (!qty) qty = 1;
      var unit = idx.unit != null ? toNumber(row[idx.unit]) : 0;
      var tot = idx.total != null ? toNumber(row[idx.total]) : 0;
      var value = tot > 0 ? tot : unit * qty;
      if (!value) continue;

      var plate = '';
      var pkg = '';
      var descDate = '';
      var m = desc.match(/penalty[:\s]*([A-Z0-9]+)\s+(\d{2}\/\d{2}\/\d{4})\s+(\d{6,})/i);
      if (m) { plate = m[1].toUpperCase(); descDate = parseDateValue(m[2]); pkg = m[3]; }
      else {
        var nums = desc.match(/\b(\d{8,})\b/g);
        if (nums && nums.length) pkg = nums[nums.length - 1];
        var dm = desc.match(/(\d{2}\/\d{2}\/\d{4})/);
        if (dm) descDate = parseDateValue(dm[1]);
        var codes = desc.match(/\b([A-Z]{3}\d[A-Z0-9]\d{2})\b/i);
        if (codes) plate = codes[1].toUpperCase();
      }
      var rawPlate = idx.plate != null && row[idx.plate] != null ? String(row[idx.plate]).trim() : '';
      if (!plate && rawPlate && /[A-Z]/i.test(rawPlate)) plate = rawPlate.toUpperCase();

      var date = (idx.start != null ? parseDateValue(row[idx.start]) : '') || descDate;
      var route = idx.route != null && row[idx.route] != null ? String(row[idx.route]).trim() : '';

      out.push([normBase(baseRaw), String(tipoRaw || '').trim().toUpperCase(), String(idx.driver != null && row[idx.driver] != null ? row[idx.driver] : '').trim(), plate, Math.round(value * 100) / 100, date, pkg, route, desc, String(baseRaw == null ? '' : baseRaw).trim()]);
    }
    if (!out.length) throw new Error('Nenhuma linha com valor foi encontrada na aba "' + sheetName + '".');
    return { sheetName: sheetName, rows: out, detected: detectQuinzenaInfo(wb.SheetNames, fileName, out) };
  }

  function driverHeaderKey(value) {
    return normKey(value).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function parseDriverWorkbook(wb) {
    var sheetNames = wb.SheetNames || [], selected = null, rows = null, idCol = -1, nameCol = -1, headerRow = 0;
    for (var s = 0; s < sheetNames.length && idCol < 0; s++) {
      var candidate = XLSX.utils.sheet_to_json(wb.Sheets[sheetNames[s]], { header: 1, defval: null, raw: true, blankrows: false });
      for (var h = 0; h < Math.min(candidate.length, 30); h++) {
        var headers = (candidate[h] || []).map(driverHeaderKey);
        var foundId = headers.findIndex(function (x) { return /^(id )?(do )?(transportador|motorista|driver|carrier)( id)?$/.test(x) || /id.*(transportador|motorista|driver|carrier)/.test(x); });
        var foundName = headers.findIndex(function (x) { return /^(nome )?(do )?(transportador|motorista|driver|carrier)( name)?$/.test(x) || /(nome|name).*(transportador|motorista|driver|carrier)/.test(x); });
        if (foundId >= 0 && foundName >= 0) { selected = sheetNames[s]; rows = candidate; idCol = foundId; nameCol = foundName; headerRow = h; break; }
      }
    }
    if (idCol < 0 || !rows) throw new Error('Não reconheci as colunas esperadas (ID do transportador e Nome do transportador).');
    var map = {};
    for (var r = headerRow + 1; r < rows.length; r++) {
      var row = rows[r] || [], id = String(row[idCol] == null ? '' : row[idCol]).trim(), name = String(row[nameCol] == null ? '' : row[nameCol]).trim();
      if (id && name && !/^id\s*$/i.test(id) && !/^nome/i.test(name)) map[id] = name;
    }
    if (!Object.keys(map).length) throw new Error('A planilha não contém nenhum motorista válido.');
    return { map: map, sheetName: selected };
  }
  function renderDriverImportStatus() {
    var box = $('pfDriverLastBox');
    if (!box) return;
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem('spot_dashboard_drivermap_v2') || 'null'); } catch (e) { saved = null; }
    if (!saved || !saved.map || !Object.keys(saved.map).length) { box.style.display = 'none'; return; }
    box.style.display = 'block';
    $('pfDriverLastDt').textContent = saved.savedAt ? new Date(saved.savedAt).toLocaleString('pt-BR') : '—';
    $('pfDriverLastMeta').textContent = fmtInt(Object.keys(saved.map).length) + ' motorista(s) mapeado(s) · ' + (saved.fileName || 'Planilha salva');
  }
  function setDriverProgress(html) {
    var box = $('pfDriverProgress');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = html;
  }
  function handleDriverFile(file) {
    if (!file) return;
    setDriverProgress('<div>Lendo ' + esc(file.name) + '...</div><div class="dim">Preparando a planilha de motoristas.</div>');
    var reader = new FileReader();
    reader.onerror = function () { setDriverProgress('<div class="err">Não foi possível ler o arquivo.</div>'); };
    reader.onload = function (evt) {
      setTimeout(function () {
        try {
          var wb = XLSX.read(new Uint8Array(evt.target.result), { type: 'array', cellDates: true, dense: true, cellHTML: false, cellStyles: false, cellNF: false, cellFormula: false });
          var parsed = parseDriverWorkbook(wb), saved = { fileName: file.name, savedAt: new Date().toISOString(), rows: Object.keys(parsed.map).length, map: parsed.map };
          localStorage.setItem('spot_dashboard_drivermap_v2', JSON.stringify(saved));
          driverMapCache = parsed.map;
          driverMapCacheSignature = JSON.stringify(saved);
          rebuildNameReferences();
          state.compSignature = '';
          renderDriverImportStatus();
          renderAll();
          setDriverProgress('<div class="ok">' + esc(file.name) + '</div><div>' + fmtInt(Object.keys(parsed.map).length) + ' motorista(s) importado(s).</div>');
        } catch (err) {
          console.error(err);
          setDriverProgress('<div class="err">' + esc(err.message || 'Erro ao carregar o relatório de motoristas.') + '</div>');
        }
      }, 30);
    };
    reader.readAsArrayBuffer(file);
  }

  function splitRowsIntoQuinzenas(rows, detected, forcedQ, forcedMonth) {
    if (forcedQ !== 'auto' || forcedMonth || detected.explicitQ) {
      var year = detected.year, month = detected.month;
      if (forcedMonth) { var parts = forcedMonth.split('-'); year = +parts[0]; month = +parts[1]; }
      return [{ key: qKey(year, month, forcedQ === 'auto' ? detected.q : +forcedQ), rows: rows }];
    }
    var groups = {};
    rows.forEach(function (row) {
      var match = String(row[5] || '').match(/^(20\d{2})-(\d{2})-(\d{2})/);
      var key = match ? qKey(+match[1], +match[2], +match[3] <= 15 ? 1 : 2) : qKey(detected.year, detected.month, detected.q);
      (groups[key] || (groups[key] = [])).push(row);
    });
    var keys = sortKeys(Object.keys(groups));
    return keys.length > 1 ? keys.map(function (key) { return { key: key, rows: groups[key] }; }) : [{ key: qKey(detected.year, detected.month, detected.q), rows: rows }];
  }
  /* --------------------------------------------------------------- import */
  function setProgress(html) {
    var box = $('pfImportProgress');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = html;
  }
  function cameraSvg() {
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M8 5l1-2h6l1 2"/></svg>';
  }
  function captureElement(element, fileName) {
    if (!window.html2canvas) { alert('O recurso de captura ainda está carregando. Tente novamente em alguns segundos.'); return; }
    var button = element.querySelector('.pf-capture-btn');
    if (button) button.classList.add('is-capturing');
    html2canvas(element, { backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--bg-main').trim() || '#050505', scale: Math.min(2, window.devicePixelRatio || 1), useCORS: true, logging: false }).then(function (canvas) {
      canvas.toBlob(function (blob) {
        if (!blob) return;
        if (navigator.clipboard && window.ClipboardItem) {
          navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () {
            if (button) { button.title = 'Imagem copiada'; setTimeout(function () { button.title = 'Capturar e copiar'; }, 2500); }
          }).catch(function () { alert('O navegador bloqueou a cópia da imagem. Permita o acesso à área de transferência e tente novamente.'); });
        } else alert('Este navegador não permite copiar imagens diretamente.');
      }, 'image/png');
    }).catch(function (err) { console.error(err); alert('Não foi possível capturar esta tela.'); }).finally(function () { if (button) button.classList.remove('is-capturing'); });
  }
  function bindCaptureButtons() {
    document.querySelectorAll('.chart-card, .import-card').forEach(function (card, index) {
      var head = card.querySelector('.chart-card-head') || card.querySelector('h3');
      if (!head || card.querySelector('.pf-card-capture')) return;
      var button = document.createElement('button');
      button.type = 'button'; button.className = 'pf-capture-btn pf-card-capture'; button.title = 'Capturar e copiar este bloco'; button.setAttribute('aria-label', 'Capturar e copiar este bloco'); button.innerHTML = cameraSvg();
      if (head.classList.contains('chart-card-head')) head.appendChild(button); else { button.style.float = 'right'; head.parentNode.insertBefore(button, head.nextSibling); }
      button.addEventListener('click', function (ev) { ev.stopPropagation(); captureElement(card, 'prefatura-bloco-' + (index + 1)); });
    });
    var pageButton = $('pfCapturePage');
    if (pageButton && !pageButton.dataset.bound) {
      pageButton.dataset.bound = '1';
      pageButton.addEventListener('click', function () { var page = document.querySelector('.page.active'); if (page) captureElement(page, 'prefatura-' + (state.page || 'pagina')); });
    }
  }
  function handleFiles(fileList) {
    var files = Array.from(fileList || []);
    if (!files.length) return;
    var forcedQ = $('pfImpQuinzena').value;
    var forcedMonth = $('pfImpMes').value;
    var startedAt = Date.now();
    var progressTimer = null;
    setProgress('<div>Lendo ' + files.length + ' arquivo(s)...</div><div class="dim">Preparando a importação...</div>');
    var messages = [];
    var done = 0;

    async function finish() {
      if (progressTimer) clearInterval(progressTimer);
      buildEntries();
      await saveStore();
      if (!state.keys.length) { renderAll(); return; }
      /* mantém o período coerente: "Tudo"/"Última" passam a incluir a planilha nova */
      if (state.filters.preset === 'tudo' || state.filters.preset === 'ultima' || !state.filters.preset) {
        applyPreset(state.filters.preset || 'tudo');
      }
      renderFilterOptions();
      renderAll();
      setProgress(messages.join('') + '<div class="dim">Concluído em ' + ((Date.now() - startedAt) / 1000).toFixed(1).replace('.', ',') + ' s.</div>');
    }

    function updateProgress(current, fileName, stage) {
      var elapsed = ((Date.now() - startedAt) / 1000).toFixed(1).replace('.', ',');
      setProgress('<div>Lendo arquivo ' + current + ' de ' + files.length + '...</div><div>' + esc(fileName) + '</div><div class="dim">' + stage + ' · ' + elapsed + ' s</div>');
    }

    progressTimer = setInterval(function () {
      if (done < files.length) updateProgress(done + 1, files[done] ? files[done].name : '', 'Ainda processando; planilhas grandes podem levar alguns segundos');
    }, 3000);

    files.forEach(function (file, fileIndex) {
      var reader = new FileReader();
      updateProgress(fileIndex + 1, file.name, 'Carregando arquivo');
      reader.onerror = function () {
        messages.push('<div class="err">' + esc(file.name) + ': não foi possível ler o arquivo.</div>');
        if (++done === files.length) finish();
      };
      reader.onload = function (evt) {
        /* Deixa o navegador pintar a etapa antes do parse síncrono do XLSX. */
        updateProgress(fileIndex + 1, file.name, 'Localizando a aba Lost pack');
        setTimeout(function () {
          try {
            var wb = XLSX.read(new Uint8Array(evt.target.result), { type: 'array', cellDates: true, dense: true, cellHTML: false, cellStyles: false, cellNF: false, cellFormula: false });
            updateProgress(fileIndex + 1, file.name, 'Lendo as linhas da aba Lost pack');
            var parsed = parseWorkbook(wb, file.name);
            var det = parsed.detected;
            var segments = splitRowsIntoQuinzenas(parsed.rows, det, forcedQ, forcedMonth);
            segments.forEach(function (segment) {
              var key = segment.key;
              var total = segment.rows.reduce(function (a, r) { return a + (Number(r[4]) || 0); }, 0);
              var segmentFileName = segments.length > 1 ? file.name + ' · ' + qLabel(key) : file.name;
              var wantedName = importNameKey(segmentFileName);
              /* mesma planilha reenviada (mesmo nome) substitui a antiga, mesmo que
                 a quinzena detectada tenha mudado; duplicatas antigas são removidas */
              var sameName = state.imports.filter(function (i) { return importNameKey(i.fileName) === wantedName; });
              var existing = sameName.find(function (i) { return i.quinzena === key; }) || sameName[0] || null;
              state.imports = state.imports.filter(function (i) { return i === existing || sameName.indexOf(i) < 0; });
              if (existing) existing.quinzena = key;
              if (existing) {
                existing.rows = segment.rows;
                existing.total = total;
                existing.sheetName = parsed.sheetName;
                existing.importedAt = new Date().toISOString();
              } else {
                state.imports.push({
                  id: 'pf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
                  fileName: segmentFileName,
                  sheetName: parsed.sheetName,
                  quinzena: key,
                  importedAt: new Date().toISOString(),
                  rows: segment.rows,
                  total: total,
                  count: segment.rows.length
                });
              }
              messages.push('<div class="ok">' + esc(file.name) + '</div><div>' + esc(qLabel(key)) + (segments.length > 1 ? ' · agrupado automaticamente' : '') + ' · ' + fmtInt(segment.rows.length) + ' pacote(s) · ' + fmtBRL(total) + '</div>');
            });
          } catch (err) {
            console.error(err);
            messages.push('<div class="err">' + esc(file.name) + ': ' + esc(err.message || 'erro ao ler a planilha') + '</div>');
          }
          if (++done === files.length) finish();
        }, 30);
      };
      reader.readAsArrayBuffer(file);
    });
  }
  function updateLastImportBox() {
    var box = $('pfLastBox');
    if (!state.imports.length) { box.style.display = 'none'; return; }
    var last = state.imports.slice().sort(function (a, b) { return String(b.importedAt).localeCompare(String(a.importedAt)); })[0];
    box.style.display = 'block';
    $('pfLastDt').textContent = last.fileName;
    $('pfLastMeta').textContent = qLabel(last.quinzena) + ' · ' + fmtInt(last.rows.length) + ' pacote(s) · ' + fmtBRL(last.total) + ' · ' + new Date(last.importedAt).toLocaleString('pt-BR');
  }

  /* ------------------------------------------------ comparação LOST x PF */
  function compPackageKey(v) { var s = String(v == null ? '' : v).trim(), m = s.match(/\b(\d{8,})\b/); return m ? m[1] : (s ? normKey(s) : ''); }
  function meaningfulName(v) {
    var s = String(v == null ? '' : v).trim(), k = normKey(s);
    return s && k !== '—' && k !== 'sem base' && k !== 'nao informado' && k !== 'nao identificado' && k !== 'n/d';
  }
  function meaningfulDriver(v) {
    var s = String(v == null ? '' : v).trim();
    return meaningfulName(s) && !/^\d+$/.test(s);
  }
  function storedDriverName(id) {
    var raw = String(id == null ? '' : id).trim();
    if (!raw) return '';
    if (/[A-Za-zÀ-ÿ]/.test(raw) && /\s/.test(raw)) return raw;
    var mapped = driverMapCache && driverMapCache[raw];
    return meaningfulName(mapped) ? String(mapped).trim() : '';
  }
  function loadDriverMapCache() {
    try {
      var raw = localStorage.getItem('spot_dashboard_drivermap_v2') || '';
      if (raw === driverMapCacheSignature) return;
      var saved = raw ? JSON.parse(raw) : null;
      driverMapCache = saved && saved.map && typeof saved.map === 'object' ? saved.map : {};
      driverMapCacheSignature = raw;
    } catch (e) {
      driverMapCache = {};
      driverMapCacheSignature = '';
    }
  }
  function rebuildNameReferences() {
    loadDriverMapCache();
    var refs = new Map();
    function add(key, base, driver) {
      if (!key) return;
      var ref = refs.get(key) || { base: '', driver: '' };
      if (!meaningfulName(ref.base) && meaningfulName(base)) ref.base = String(base).trim();
      if (!meaningfulDriver(ref.driver) && meaningfulDriver(driver)) ref.driver = String(driver).trim();
      refs.set(key, ref);
    }
    state.entries.forEach(function (entry) {
      add(compPackageKey(entry.packageNumber || entry.pkg || entry.description), entry.baseName || entry.base, entry.driver);
    });
    state.compLost.forEach(function (imp) {
      (imp.entries || []).forEach(function (entry) {
        var driver = entry.motorista || entry.driverName || storedDriverName(entry.driverId) || entry.driverId;
        add(compPackageKey(entry.pacote || entry.package || entry.idPacote), entry.baseName || entry.nomeBase || entry.base || entry.origem || entry.destino, driver);
      });
    });
    state.nameRefs = refs;
    state.entries.forEach(function (entry) {
      var ref = refs.get(compPackageKey(entry.packageNumber || entry.pkg || entry.description));
      if (!ref) return;
      if (!meaningfulName(entry.baseName) && meaningfulName(ref.base)) entry.baseName = ref.base;
      if (!meaningfulDriver(entry.driver) && meaningfulDriver(ref.driver)) { entry.driver = ref.driver; entry.driverKey = normKey(ref.driver); }
      var mappedDriver = storedDriverName(entry.driver);
      if (mappedDriver) { entry.driver = mappedDriver; entry.driverKey = normKey(mappedDriver); }
    });
  }
  function compMonth(v) { var d = parseDateValue(v); return d ? d.slice(0, 7) : ''; }
  function compMonthLabel(k) { if (!k) return 'Sem mês'; var p = k.split('-'); return MONTH_ABBR[(+p[1] || 1) - 1] + '/' + p[0]; }
  function loadLostForComparison() {
    return new Promise(function (resolve) {
      function fallback() { try { var raw = localStorage.getItem('spot_dashboard_imports_v1'); resolve(raw ? JSON.parse(raw) : []); } catch (e) { resolve([]); } }
      if (!window.indexedDB) return fallback();
      var req; try { req = indexedDB.open('spot_dashboard_imports_db_v1', 1); } catch (e) { return fallback(); }
      req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains('app')) req.result.createObjectStore('app', { keyPath: 'key' }); };
      req.onerror = fallback;
      req.onsuccess = function () { var db = req.result; if (!db.objectStoreNames.contains('app')) return fallback(); var r = db.transaction('app', 'readonly').objectStore('app').getAll(); r.onerror = fallback; r.onsuccess = function () { var all = r.result || [], idx = all.find(function (x) { return x && x.key === 'imports-index'; }), list = []; if (idx && Array.isArray(idx.ids)) { var byId = new Map(); all.forEach(function (x) { if (x && /^imp:/.test(x.key || '') && x.payload) byId.set(x.payload.id, x.payload); }); list = idx.ids.map(function (id) { return byId.get(id); }).filter(Boolean); } else { var old = all.find(function (x) { return x && x.key === 'imports' && Array.isArray(x.payload); }); list = old ? old.payload : []; } resolve(list); }; };
    });
  }
  function prepareComparison() {
    var by = new Map();
    state.entries.forEach(function (e) { var key = compPackageKey(e.pkg || e.packageNumber || e.description); if (!key) return; var ref = state.nameRefs.get(key) || {}; var g = by.get(key) || { key: key, pf: 0, lost: 0, pfMonth: '', lostMonth: '', pfQ: '', base: '', regional: '', driver: '', pfRows: 0, lostRows: 0 }; g.pf += Number(e.value) || 0; g.pfRows++; g.pfMonth = g.pfMonth || (e.q ? e.q.slice(0, 7) : compMonth(e.date)); g.pfQ = g.pfQ || e.q || ''; g.base = g.base || ref.base || e.baseName || e.base || 'SEM BASE'; g.regional = g.regional || e.regional || 'SEM BASE'; g.driver = g.driver || ref.driver || e.driver || 'NÃO INFORMADO'; by.set(key, g); });
    state.compLost.forEach(function (imp) { var month = compMonth(imp.importDate); (imp.entries || []).forEach(function (e) { var key = compPackageKey(e.pacote || e.package || e.idPacote); if (!key) return; var ref = state.nameRefs.get(key) || {}; var g = by.get(key) || { key: key, pf: 0, lost: 0, pfMonth: '', lostMonth: '', pfQ: '', base: '', regional: '', driver: '', pfRows: 0, lostRows: 0 }; g.lost += toNumber(e.valor != null ? e.valor : e.value); g.lostRows++; g.lostMonth = g.lostMonth || month || compMonth(e.date); g.base = g.base || ref.base || e.baseName || e.nomeBase || e.base || 'SEM BASE'; g.regional = g.regional || regionalFromBase(e.base || ''); g.driver = g.driver || ref.driver || e.motorista || e.driver || 'NÃO INFORMADO'; by.set(key, g); }); });
    state.compRows = Array.from(by.values()).map(function (g) { g.month = g.pfMonth || g.lostMonth || ''; g.diff = g.pf - g.lost; g.status = g.pf > 0 && g.lost > 0 ? 'AMBOS' : (g.lost > 0 ? 'LOST' : 'PF'); return g; });
    state.compMonths = Array.from(new Set(state.compRows.map(function (g) { return g.month; }).filter(Boolean))).sort();
  }
  function comparisonSignature() {
    var pf = state.imports.map(function (i) { return i.id + ':' + (i.importedAt || '') + ':' + (i.rows || []).length; }).join('|');
    var lost = state.compLost.map(function (i) { return (i.id || i.fileName || '') + ':' + (i.savedAt || '') + ':' + (i.importDate || '') + ':' + ((i.entries || []).length); }).join('|');
    return pf + '//' + lost;
  }
  function comparisonFiltered() { var from = $('pfCompFrom').value, to = $('pfCompTo').value, status = $('pfCompStatus').value, search = normKey($('pfCompSearch').value), months = state.compMonths, i0 = from ? months.indexOf(from) : 0, i1 = to ? months.indexOf(to) : months.length - 1; if (i0 < 0) i0 = 0; if (i1 < 0) i1 = months.length - 1; if (i1 < i0) { var t = i0; i0 = i1; i1 = t; } return state.compRows.filter(function (g) { var mi = months.indexOf(g.month); return (!months.length || (mi >= i0 && mi <= i1)) && (status === 'TODOS' || g.status === status) && (!search || normKey(g.key + ' ' + g.base + ' ' + g.driver).indexOf(search) >= 0); }); }
  function renderComparacao() {
    var months = state.compMonths, opts = '<option value="">Todos</option>' + months.map(function (m) { return '<option value="' + m + '">' + compMonthLabel(m) + '</option>'; }).join(''), oldFrom = $('pfCompFrom').value, oldTo = $('pfCompTo').value; $('pfCompFrom').innerHTML = opts; $('pfCompTo').innerHTML = opts; $('pfCompFrom').value = oldFrom; $('pfCompTo').value = oldTo;
    var list = comparisonFiltered(); if (!list.length) { $('pfCompDataSource').textContent = state.compLost.length ? 'Nenhum pacote no filtro' : 'Nenhuma planilha LOST encontrada'; } else $('pfCompDataSource').textContent = fmtInt(state.compLost.length) + ' planilha(s) LOST · ' + fmtInt(list.length) + ' pacote(s)';
    var pf = list.reduce(function (a, g) { return a + g.pf; }, 0), lost = list.reduce(function (a, g) { return a + g.lost; }, 0), both = list.filter(function (g) { return g.status === 'AMBOS'; }), validPf = both.reduce(function (a, g) { return a + g.pf; }, 0), validLost = both.reduce(function (a, g) { return a + g.lost; }, 0); $('pfCompPf').textContent = fmtBRL(pf); $('pfCompLost').textContent = fmtBRL(lost); $('pfCompBoth').textContent = fmtBRL(validPf); $('pfCompOnlyLost').textContent = fmtBRL(list.filter(function (g) { return g.status === 'LOST'; }).reduce(function (a, g) { return a + g.lost; }, 0)); $('pfCompDiff').textContent = fmtBRL(validPf - validLost); $('pfCompCount').textContent = fmtInt(list.length);
    var byMonth = new Map(); list.forEach(function (g) { var x = byMonth.get(g.month) || { pf: 0, lost: 0, matchedPf: 0, matchedLost: 0, both: 0, onlyLost: 0 }; x.pf += g.pf; x.lost += g.lost; if (g.status === 'AMBOS') { x.both++; x.matchedPf += g.pf; x.matchedLost += g.lost; } if (g.status === 'LOST') x.onlyLost++; byMonth.set(g.month, x); }); var mkeys = Array.from(byMonth.keys()).sort();
    $('pfCompNarrative').innerHTML = mkeys.length ? mkeys.map(function (m) { var x = byMonth.get(m), diff = x.matchedPf - x.matchedLost, pct = x.matchedLost ? (diff / x.matchedLost) * 100 : null, coverage = x.lost ? (x.matchedLost / x.lost) * 100 : null, cls = diff > 0.005 ? 'above' : (diff < -0.005 ? 'below' : 'equal'), pctText = pct == null ? 'sem base comum para calcular o percentual' : (pct > 0 ? '+' : '') + fmtPct(pct) + ' referente ao LOST dos pacotes comuns', coverageText = coverage == null ? 'sem LOST total no mês' : fmtPct(coverage) + ' do LOST está na base comum', phrase = x.both ? (diff < -0.005 ? '<strong>PRÉ FATURA VENCEU</strong>: nos ' + fmtInt(x.both) + ' pacotes comuns, ficou ' + fmtBRL(Math.abs(diff)) + ' abaixo do LOST (' + pctText + ').' : diff > 0.005 ? '<strong>LOST VENCEU</strong>: nos ' + fmtInt(x.both) + ' pacotes comuns, ficou ' + fmtBRL(diff) + ' abaixo da Pré Fatura (' + pctText + ').' : '<strong>EMPATE</strong>: nos ' + fmtInt(x.both) + ' pacotes comuns, os valores ficaram iguais.') : 'Não há pacotes comuns suficientes neste mês para uma comparação válida.'; return '<div class="pf-comp-monthline ' + cls + '"><div class="month">' + esc(compMonthLabel(m)) + '</div><div class="metric"><small>Pré Fatura comum ' + esc(compMonthLabel(m)) + '</small><strong>' + fmtBRL(x.matchedPf) + '</strong></div><div class="metric"><small>LOST comum ' + esc(compMonthLabel(m)) + '</small><strong>' + fmtBRL(x.matchedLost) + '</strong></div><div class="metric difference"><small>Diferença válida Pré - LOST</small><strong>' + fmtBRL(diff) + (pct == null ? '' : ' · ' + (pct > 0 ? '+' : '') + fmtPct(pct)) + '</strong></div><div class="metric"><small>Divisão válida do LOST</small><strong>' + coverageText + '</strong></div><div class="narrative">' + phrase + '</div></div>'; }).join('') : 'Importe as planilhas para visualizar a comparação por mês.';
    $('pfCompMonthBody').innerHTML = mkeys.map(function (m) { var x = byMonth.get(m), pfClass = x.matchedPf > x.matchedLost ? 'pf-comp-value-high' : (x.matchedPf < x.matchedLost ? 'pf-comp-value-low' : ''), lostClass = x.matchedLost > x.matchedPf ? 'pf-comp-value-high' : (x.matchedLost < x.matchedPf ? 'pf-comp-value-low' : ''); return '<tr><td><strong>' + compMonthLabel(m) + '</strong></td><td class="num valor ' + pfClass + '">' + fmtBRL(x.matchedPf) + '</td><td class="num valor ' + lostClass + '">' + fmtBRL(x.matchedLost) + '</td><td class="num valor">' + fmtBRL(x.matchedPf - x.matchedLost) + '</td></tr>'; }).join('') || '<tr class="pf-empty-row"><td colspan="4">Nenhum pacote no filtro.</td></tr>';
    var displayRows = list.slice().sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); }), hiddenCount = Math.max(0, displayRows.length - state.compVisibleLimit);
    displayRows = displayRows.slice(0, state.compVisibleLimit);
    $('pfCompRows').innerHTML = displayRows.map(function (g) { return '<tr><td><strong>' + esc(g.key) + '</strong></td><td>' + esc(compMonthLabel(g.month)) + '</td><td>' + esc(g.regional) + '</td><td>' + esc(g.base) + '</td><td>' + esc(g.driver) + '</td><td class="num valor">' + fmtBRL(g.pf) + '</td><td class="num valor">' + fmtBRL(g.lost) + '</td><td class="num valor">' + fmtBRL(g.diff) + '</td><td>' + (g.status === 'AMBOS' ? 'Nos dois' : g.status === 'LOST' ? 'Somente LOST' : 'Somente Pré Fatura') + '</td><td><a href="https://envios.adminml.com/logistics/package-management/package/' + encodeURIComponent(g.key) + '" target="_blank" rel="noopener">Abrir</a></td></tr>'; }).join('') || '<tr class="pf-empty-row"><td colspan="10">Nenhum pacote no filtro.</td></tr>';
    if (hiddenCount) $('pfCompRows').insertAdjacentHTML('beforeend', '<tr class="pf-empty-row"><td colspan="10">Exibindo os 500 maiores desvios. Os ' + fmtInt(hiddenCount) + ' demais pacotes continuam disponíveis no Excel.</td></tr>');
    drawChart('pfCompMonthChart', { type: 'bar', data: { labels: mkeys.map(compMonthLabel), datasets: [{ label: 'Pré Fatura comum', data: mkeys.map(function (m) { return byMonth.get(m).matchedPf; }), backgroundColor: mkeys.map(function (m) { var x = byMonth.get(m); return x.matchedPf > x.matchedLost ? '#ff5252' : (x.matchedPf < x.matchedLost ? '#8dc63f' : '#8a8a8a'); }) }, { label: 'LOST comum', data: mkeys.map(function (m) { return byMonth.get(m).matchedLost; }), backgroundColor: mkeys.map(function (m) { var x = byMonth.get(m); return x.matchedLost > x.matchedPf ? '#ff5252' : (x.matchedLost < x.matchedPf ? '#8dc63f' : '#8a8a8a'); }) }] }, options: { scales: { y: { ticks: { callback: function (v) { return fmtShortBRL(v); } } } } } });
  }
  function exportComparisonWorkbook() {
    if (!window.XLSX) { alert('A biblioteca de Excel ainda está carregando. Tente novamente.'); return; }
    var list = comparisonFiltered(), wb = XLSX.utils.book_new();
    var money = function (v) { return Number(v) || 0; }, sum = function (a, f) { return a.reduce(function (x, y) { return x + money(f(y)); }, 0); };
    var pf = sum(list, function (g) { return g.pf; }), lost = sum(list, function (g) { return g.lost; });
    function sheet(name, rows, widths) { var ws = XLSX.utils.aoa_to_sheet(rows); if (rows.length) { ws['!autofilter'] = { ref: 'A1:' + XLSX.utils.encode_cell({ r: rows.length - 1, c: rows[0].length - 1 }) }; ws['!freeze'] = { xSplit: 0, ySplit: 1 }; ws['!cols'] = (widths || rows[0].map(function () { return 18; })).map(function (w) { return { wch: w }; }); for (var c = 0; c < rows[0].length; c++) { var cell = ws[XLSX.utils.encode_cell({ r: 0, c: c })]; if (cell) cell.s = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1E5631' } }, alignment: { horizontal: 'center' } }; } } XLSX.utils.book_append_sheet(wb, ws, name); }
    sheet('Resumo', [['REVIEW LOST X PRÉ FATURA'], ['Período analisado', (state.compMonths[0] || '') + ' até ' + (state.compMonths[state.compMonths.length - 1] || '')], [], ['Indicador', 'Valor'], ['Total Pré Fatura', pf], ['Total LOST', lost], ['Diferença Pré - LOST', pf - lost], ['Pacotes conferidos', list.length], ['Nos dois', list.filter(function (g) { return g.status === 'AMBOS'; }).length], ['Somente LOST', list.filter(function (g) { return g.status === 'LOST'; }).length], ['Somente Pré Fatura', list.filter(function (g) { return g.status === 'PF'; }).length]], [28, 24]);
    var byMonth = new Map(); list.forEach(function (g) { var x = byMonth.get(g.month) || { pf: 0, lost: 0, matchedPf: 0, matchedLost: 0, both: 0, onlyLost: 0, onlyPf: 0 }; x.pf += g.pf; x.lost += g.lost; if (g.status === 'AMBOS') { x.both++; x.matchedPf += g.pf; x.matchedLost += g.lost; } else if (g.status === 'LOST') x.onlyLost++; else x.onlyPf++; byMonth.set(g.month, x); });
    sheet('Mensal', [['Mês', 'Pré Fatura comum (R$)', 'LOST comum (R$)', 'LOST total (R$)', 'Divisão válida do LOST (%)', 'Diferença válida (R$)', 'Diferença (%) referente ao LOST comum']].concat(Array.from(byMonth.keys()).sort().map(function (m) { var x = byMonth.get(m), d = x.matchedPf - x.matchedLost; return [compMonthLabel(m), x.matchedPf, x.matchedLost, x.lost, x.lost ? (x.matchedLost / x.lost) * 100 : null, d, x.matchedLost ? (d / x.matchedLost) * 100 : null]; })), [16, 24, 20, 18, 24, 22, 32]);
    var byQ = new Map(); list.forEach(function (g) { var q = g.pfQ || (g.month ? g.month + ' · período' : 'Sem quinzena'); var x = byQ.get(q) || { pf: 0, lost: 0, count: 0 }; x.pf += g.pf; x.lost += g.lost; x.count++; byQ.set(q, x); });
    sheet('Por Quinzena', [['Quinzena / período', 'Pré Fatura (R$)', 'LOST (R$)', 'Diferença (R$)', 'Pacotes']].concat(Array.from(byQ.keys()).sort().map(function (q) { var x = byQ.get(q); return [qLabel(q) !== q ? qLabel(q) : q, x.pf, x.lost, x.pf - x.lost, x.count]; })), [25, 20, 20, 20, 14]);
    function grouped(field) { var map = new Map(); list.forEach(function (g) { var k = g[field] || 'SEM INFORMACAO', x = map.get(k) || { pf: 0, lost: 0, count: 0 }; x.pf += g.pf; x.lost += g.lost; x.count++; map.set(k, x); }); return Array.from(map.keys()).sort(function (a, b) { return map.get(b).pf - map.get(a).pf; }).map(function (k) { var x = map.get(k); return [k, x.pf, x.lost, x.pf - x.lost, x.count]; }); }
    sheet('Regionais', [['Regional', 'Pré Fatura (R$)', 'LOST (R$)', 'Diferença (R$)', 'Pacotes']].concat(grouped('regional')), [24, 20, 20, 20, 14]);
    sheet('Bases', [['Base', 'Regional', 'Pré Fatura (R$)', 'LOST (R$)', 'Diferença (R$)', 'Pacotes']].concat((function () { var map = new Map(); list.forEach(function (g) { var k = g.base || 'SEM BASE', x = map.get(k) || { regional: g.regional, pf: 0, lost: 0, count: 0 }; x.pf += g.pf; x.lost += g.lost; x.count++; map.set(k, x); }); return Array.from(map.keys()).sort(function (a, b) { return map.get(b).pf - map.get(a).pf; }).map(function (k) { var x = map.get(k); return [k, x.regional, x.pf, x.lost, x.pf - x.lost, x.count]; }); })()), [22, 24, 20, 20, 20, 14]);
    sheet('Pacotes', [['Pacote', 'Mês', 'Regional', 'Base', 'Motorista', 'Pré Fatura (R$)', 'LOST (R$)', 'Diferença (R$)', 'Status', 'Link Logistics']].concat(list.slice().sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); }).map(function (g) { return [g.key, compMonthLabel(g.month), g.regional, g.base, g.driver, g.pf, g.lost, g.diff, g.status === 'AMBOS' ? 'Nos dois' : g.status === 'LOST' ? 'Somente LOST' : 'Somente Pré Fatura', 'https://envios.adminml.com/logistics/package-management/package/' + g.key]; })), [18, 14, 24, 22, 28, 20, 18, 20, 20, 65]);
    wb.Props = { Title: 'Comparação LOST x Pré Fatura', Subject: 'Review financeiro para bonificação', CreatedDate: new Date() };
    XLSX.writeFile(wb, 'review-lost-pre-fatura.xlsx');
  }

  /* --------------------------------------------------------------- render */
  function renderAll() {
    var hasData = state.entries.length > 0;
    if (state.page === 'comparacao') {
      var sig = comparisonSignature();
      if (sig !== state.compSignature) { prepareComparison(); state.compSignature = sig; }
    }
    $('pfEmpty').hidden = hasData || state.page === 'importar';
    $('pfFilters').style.display = state.page === 'importar' ? 'none' : '';
    renderFilterOptions();
    renderRepeatAlert();
    if (state.page === 'geral') renderGeral();
    else if (state.page === 'regionais') renderRegionais();
    else if (state.page === 'motoristas') renderMotoristas();
    else if (state.page === 'tempo') renderTempo();
    else if (state.page === 'comparacao') renderComparacao();
    else if (state.page === 'importar') { renderImportar(); updateLastImportBox(); }
  }
  function setPage(page) {
    state.page = page;
    document.querySelectorAll('.nav-btn[data-page]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.page === page);
    });
    document.querySelectorAll('.page').forEach(function (p) {
      p.classList.toggle('active', p.id === 'page-' + page);
    });
    if (page !== 'regionais') { state.baseDetail = null; }
    if (page !== 'motoristas') { state.driverDetail = null; }
    renderAll();
  }

  /* ----------------------------------------------------------------- tema */
  function applyTheme(theme) {
    var de = document.documentElement;
    de.classList.remove('theme-light', 'theme-pink');
    if (theme === 'light') de.classList.add('theme-light');
    try { localStorage.setItem('spot_dashboard_theme_v1', theme); } catch (e) { }
    document.querySelectorAll('#themeMenu .theme-option').forEach(function (b) {
      b.classList.toggle('active', b.dataset.theme === theme);
    });
    renderAll();
  }

  /* ---------------------------------------------------------------- eventos */
  function bind() {
    document.querySelectorAll('.nav-btn[data-page]').forEach(function (b) {
      b.addEventListener('click', function () { setPage(b.dataset.page); });
    });
    $('pfEmptyGo').addEventListener('click', function () { setPage('importar'); });
    $('pfToggleOriginalValue').addEventListener('click', function () {
      state.showSimulatedValue = !state.showSimulatedValue;
      renderGeral();
    });

    $('pfFrom').addEventListener('change', function () {
      state.filters.from = this.value;
      state.filters.preset = '';
      document.querySelectorAll('#pfPresets .preset-btn').forEach(function (b) { b.classList.remove('active'); });
      renderAll();
    });
    $('pfTo').addEventListener('change', function () {
      state.filters.to = this.value;
      state.filters.preset = '';
      document.querySelectorAll('#pfPresets .preset-btn').forEach(function (b) { b.classList.remove('active'); });
      renderAll();
    });
    document.querySelectorAll('#pfPresets .preset-btn').forEach(function (b) {
      b.addEventListener('click', function () { applyPreset(b.dataset.preset); renderAll(); });
    });
    $('pfRegional').addEventListener('change', function () {
      state.filters.regional = this.value;
      state.filters.base = 'TODAS';
      renderAll();
    });
    $('pfBase').addEventListener('change', function () {
      state.filters.base = this.value;
      state.baseDetail = null;
      renderAll();
    });
    document.querySelectorAll('#pfTipoToggle .toggle-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.filters.tipo = b.dataset.tipo;
        renderAll();
      });
    });
    var searchTimer = null;
    $('pfSearch').addEventListener('input', function () {
      var v = this.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { state.filters.search = v; renderAll(); }, 250);
    });
    $('pfReset').addEventListener('click', function () {
      state.filters = { from: state.keys[0] || '', to: state.keys[state.keys.length - 1] || '', regional: 'TODOS', base: 'TODAS', tipo: 'TODOS', search: '', preset: 'tudo' };
      state.baseDetail = null;
      state.driverDetail = null;
      renderAll();
    });

    /* cliques nas tabelas */
    document.addEventListener('click', function (ev) {
      var toggle = ev.target.closest ? ev.target.closest('.pf-repeat-toggle') : null;
      if (toggle) {
        ev.preventDefault();
        var target = $(toggle.dataset.target);
        if (!target) return;
        var open = target.hidden;
        target.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open ? (toggle.dataset.target === 'pfRepeatBodyWrap' ? 'Minimizar IDs' : 'Ocultar explicação') : (toggle.dataset.target === 'pfRepeatBodyWrap' ? 'Mostrar IDs' : 'Mostrar explicação');
        return;
      }
      var repeatButton = ev.target.closest ? ev.target.closest('[data-repeat-id]') : null;
      if (repeatButton) {
        ev.preventDefault();
        state.filters.search = repeatButton.dataset.repeatId || '';
        state.filters.from = state.keys[0] || '';
        state.filters.to = state.keys[state.keys.length - 1] || '';
        state.filters.regional = 'TODOS';
        state.filters.base = 'TODAS';
        state.filters.tipo = 'TODOS';
        state.filters.preset = 'tudo';
        state.driverDetail = null;
        state.page = 'motoristas';
        document.querySelectorAll('.nav-btn[data-page]').forEach(function (b) { b.classList.toggle('active', b.dataset.page === 'motoristas'); });
        document.querySelectorAll('.page').forEach(function (p) { p.classList.toggle('active', p.id === 'page-motoristas'); });
        renderAll();
        return;
      }
      var tr = ev.target.closest ? ev.target.closest('tr[data-base],tr[data-driver],tr[data-regional]') : null;
      if (!tr) return;
      if (ev.target.closest('button,a,select,input')) return;
      if (tr.dataset.base) {
        state.baseDetail = state.baseDetail === tr.dataset.base ? null : tr.dataset.base;
        renderRegionais();
      } else if (tr.dataset.driver) {
        state.driverDetail = state.driverDetail === tr.dataset.driver ? null : tr.dataset.driver;
        renderMotoristas();
      } else if (tr.dataset.regional) {
        state.filters.regional = tr.dataset.regional;
        state.filters.base = 'TODAS';
        renderAll();
      }
    });

    /* motoristas */
    $('pfDriverMin').addEventListener('change', function () {
      state.driverMin = toNumber(this.value);
      renderMotoristas();
    });
    $('pfDriverTop').addEventListener('change', function () { state.driverTop = this.value; renderMotoristas(); });
    $('pfDriverSort').addEventListener('change', function () { state.driverSort = this.value; renderMotoristas(); });
    $('pfDriverCsv').addEventListener('click', function () {
      var list = filteredEntries();
      var byDriver = groupBy(list, function (e) { return e.driverKey; }, function (e) { return e.driver; });
      var arr = Array.from(byDriver.values()).sort(function (a, b) { return b.value - a.value; });
      var rows = [['Motorista', 'Valor', 'Pacotes', 'Bases', 'Regionais', 'Quinzenas']];
      arr.forEach(function (g) {
        rows.push([bestName(g), g.value.toFixed(2).replace('.', ','), g.count, Array.from(g.bases).join(' | '), Array.from(g.regions).join(' | '), g.qs.size]);
      });
      downloadCsv('prefatura-motoristas.csv', rows);
    });

    /* bases */
    $('pfBasesCsv').addEventListener('click', function () {
      var list = filteredEntries();
      var byBase = groupBy(list, function (e) { return e.base; });
      var arr = Array.from(byBase.values()).sort(function (a, b) { return b.value - a.value; });
      var rows = [['Base', 'Regional', 'Valor', 'Pacotes', 'Motoristas', 'Quinzenas']];
      arr.forEach(function (g) {
        rows.push([g.key, Array.from(g.regions).join(' | '), g.value.toFixed(2).replace('.', ','), g.count, g.drivers.size, g.qs.size]);
      });
      downloadCsv('prefatura-bases.csv', rows);
    });
    $('pfBaseDetailClose').addEventListener('click', function () { state.baseDetail = null; renderRegionais(); });
    $('pfDriverDetailClose').addEventListener('click', function () { state.driverDetail = null; renderMotoristas(); });

    /* tempo */
    $('pfTempoAgrup').addEventListener('change', function () { state.tempoAgrup = this.value; renderTempo(); });
    $('pfTempoModo').addEventListener('change', function () { state.tempoModo = this.value; renderTempo(); });
    $('pfTempoMetrica').addEventListener('change', function () { state.tempoMetrica = this.value; renderTempo(); });
    $('pfTempoAcumulado').addEventListener('change', function () { state.tempoAcumulado = this.checked; renderTempo(); });

    ['pfCompFrom', 'pfCompTo', 'pfCompStatus'].forEach(function (id) { $(id).addEventListener('change', renderComparacao); });
    var compSearchTimer = null;
    $('pfCompSearch').addEventListener('input', function () { clearTimeout(compSearchTimer); compSearchTimer = setTimeout(renderComparacao, 220); });
    $('pfCompRefresh').addEventListener('click', function () { loadLostForComparison().then(function (list) { state.compLost = list; rebuildNameReferences(); prepareComparison(); state.compSignature = comparisonSignature(); renderComparacao(); }); });
    $('pfCompPrint').addEventListener('click', function () { captureElement($('page-comparacao'), 'review-lost-pre-fatura'); });
    $('pfCompExcel').addEventListener('click', exportComparisonWorkbook);
    $('pfCompImportPf').addEventListener('click', function () { setPage('importar'); });
    $('pfCompCsv').addEventListener('click', function () { var rows = [['Pacote', 'Mês', 'Regional', 'Base', 'Motorista', 'Pré Fatura', 'LOST', 'Diferença', 'Status']]; comparisonFiltered().forEach(function (g) { rows.push([g.key, compMonthLabel(g.month), g.regional, g.base, g.driver, g.pf.toFixed(2).replace('.', ','), g.lost.toFixed(2).replace('.', ','), g.diff.toFixed(2).replace('.', ','), g.status]); }); downloadCsv('comparacao-lost-prefatura.csv', rows); });

    /* importação */
    $('pfFileInput').addEventListener('change', function () {
      handleFiles(this.files);
      this.value = '';
    });
    $('pfDriverFileInput').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (file) handleDriverFile(file);
      this.value = '';
    });
    $('pfImportsBody').addEventListener('change', function (ev) {
      var sel = ev.target.closest('select[data-imp-q]');
      var mon = ev.target.closest('input[data-imp-m]');
      if (sel) {
        var imp = state.imports.find(function (i) { return i.id === sel.dataset.impQ; });
        if (imp) {
          var p = qParts(imp.quinzena);
          imp.quinzena = qKey(p.year, p.month, +sel.value);
          saveStore(); buildEntries(); renderImportar(); renderFilterOptions();
        }
      } else if (mon) {
        var imp2 = state.imports.find(function (i) { return i.id === mon.dataset.impM; });
        if (imp2 && mon.value) {
          var mm = mon.value.split('-');
          var p2 = qParts(imp2.quinzena);
          imp2.quinzena = qKey(+mm[0], +mm[1], p2.q || 1);
          saveStore(); buildEntries(); renderImportar(); renderFilterOptions();
        }
      }
    });
    $('pfImportsBody').addEventListener('click', function (ev) {
      var btn = ev.target.closest('button[data-imp-del]');
      if (!btn) return;
      var imp = state.imports.find(function (i) { return i.id === btn.dataset.impDel; });
      if (!imp) return;
      if (!confirm('Excluir a planilha "' + imp.fileName + '"?\nEla deixa de somar na quinzena ' + qLabel(imp.quinzena) + '.')) return;
      state.imports = state.imports.filter(function (i) { return i.id !== imp.id; });
      saveStore();
      buildEntries();
      if (!state.keys.length) { state.filters.from = ''; state.filters.to = ''; }
      renderAll();
    });

    /* tema */
    var themeButton = $('themeButton'), themeMenu = $('themeMenu');
    themeButton.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var open = themeMenu.classList.toggle('show');
      themeButton.setAttribute('aria-expanded', String(open));
    });
    document.querySelectorAll('#themeMenu .theme-option').forEach(function (b) {
      b.addEventListener('click', function () {
        applyTheme(b.dataset.theme);
        themeMenu.classList.remove('show');
        themeButton.setAttribute('aria-expanded', 'false');
      });
    });
    document.addEventListener('click', function (ev) {
      if (!themeMenu.contains(ev.target) && ev.target !== themeButton) {
        themeMenu.classList.remove('show');
        themeButton.setAttribute('aria-expanded', 'false');
      }
    });
  }

  /* ------------------------------------------------------------------ init */
  async function init() {
    if (window.Chart) {
      Chart.defaults.font.family = "'Plus Jakarta Sans', system-ui, sans-serif";
      Chart.defaults.font.size = 11;
      Chart.defaults.color = tickColor();
    }
    await loadStore();
    buildEntries();
    state.compLost = await loadLostForComparison();
    rebuildNameReferences();
    if (state.keys.length) {
      state.filters.from = state.keys[0];
      state.filters.to = state.keys[state.keys.length - 1];
    }
    bind();
    var current = 'dark';
    try { var t = localStorage.getItem('spot_dashboard_theme_v1'); if (t === 'light') current = 'light'; } catch (e) { }
    document.querySelectorAll('#themeMenu .theme-option').forEach(function (b) { b.classList.toggle('active', b.dataset.theme === current); });
    renderAll();
    bindCaptureButtons();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
