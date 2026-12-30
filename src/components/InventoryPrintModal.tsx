import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Download, X, Utensils, Wine, RotateCcw } from 'lucide-react';
import { Ingredient, Category, Supplier } from '../types';
import { isDrinkCategoryName } from '../utils/categoryGroup';

interface InventoryPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  ingredients: Ingredient[];
  categories: Category[];
  suppliers: Supplier[];
}

type PrintGroup = 'food' | 'drink' | 'exclude';
type TargetScope = 'both' | 'food' | 'drink';
type SortMode = 'default' | 'name';

const STORAGE_KEY_GROUPS = 'inventory_print_category_groups_v1';

const inferCategoryGroup = (categoryName: string): PrintGroup => {
  if (isDrinkCategoryName(categoryName)) {
    return 'drink';
  }
  return 'food';
};

const loadSavedGroupMap = (): Record<string, PrintGroup> => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_GROUPS);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const escapeCsv = (val: string | number) => {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export const InventoryPrintModal: React.FC<InventoryPrintModalProps> = ({
  isOpen,
  onClose,
  ingredients,
  categories,
  suppliers,
}) => {
  const now = new Date();
  const defaultPeriod = `${now.getFullYear()}年${now.getMonth() + 1}月度`;

  const [periodLabel, setPeriodLabel] = useState(defaultPeriod);
  const [targetScope, setTargetScope] = useState<TargetScope>('both');
  const [sortMode, setSortMode] = useState<SortMode>('name');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [showPurchaseSpec, setShowPurchaseSpec] = useState(true);
  const [showPreviousStock, setShowPreviousStock] = useState(false);
  const [pageBreakByCategory, setPageBreakByCategory] = useState(false);
  const [blankRowsPerCategory, setBlankRowsPerCategory] = useState(2);
  const [savedGroupMap, setSavedGroupMap] = useState<Record<string, PrintGroup>>(loadSavedGroupMap);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_GROUPS, JSON.stringify(savedGroupMap));
    } catch {
      // ignore storage quota errors
    }
  }, [savedGroupMap]);

  // 出力対象となる食材一覧（状態フィルター後）
  const activeIngredients = useMemo(() => {
    return ingredients.filter((ing) => includeInactive || ing.status === 'active');
  }, [ingredients, includeInactive]);

  // 食材が1件以上存在するカテゴリ一覧（同名カテゴリは1つに統合、未分類も含む）
  const usedCategories = useMemo(() => {
    const catNameById = new Map<string, string>();
    categories.forEach((c) => {
      catNameById.set(c.id, c.name.trim() || '未分類');
    });

    const map = new Map<string, Ingredient[]>();

    activeIngredients.forEach((ing) => {
      const catName = (ing.categoryId && catNameById.get(ing.categoryId)) || '未分類';
      if (!map.has(catName)) map.set(catName, []);
      map.get(catName)!.push(ing);
    });

    // カテゴリの並び順は「より多くの食材が属している元カテゴリ（common優先）」の登場順をベースにする
    const orderedNames: string[] = [];
    const seen = new Set<string>();

    // common / ingredient の元カテゴリ順を優先して自然な棚卸順にする
    const prioritizedCategories = [
      ...categories.filter((c) => !c.type || c.type === 'common' || c.type === 'ingredient'),
      ...categories.filter((c) => c.type === 'prep' || c.type === 'recipe'),
    ];

    prioritizedCategories.forEach((cat) => {
      const name = cat.name.trim() || '未分類';
      if (!seen.has(name) && map.has(name)) {
        seen.add(name);
        orderedNames.push(name);
      }
    });

    // 万が一リストにない名前（未分類など）が残っていれば末尾に追加
    map.forEach((_items, name) => {
      if (!seen.has(name)) {
        seen.add(name);
        orderedNames.push(name);
      }
    });

    // フード系を上、ドリンク系を最後（下）に整列
    orderedNames.sort((a, b) => {
      const drinkA = isDrinkCategoryName(a) ? 1 : 0;
      const drinkB = isDrinkCategoryName(b) ? 1 : 0;
      return drinkA - drinkB;
    });

    return orderedNames.map((name) => {
      const items = map.get(name)!;
      const sortedItems =
        sortMode === 'name'
          ? [...items].sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }))
          : items;
      return { id: name, name, items: sortedItems };
    });
  }, [activeIngredients, categories, sortMode]);

  const getCategoryGroup = (catId: string, catName: string): PrintGroup => {
    return savedGroupMap[catId] || inferCategoryGroup(catName);
  };

  const setCategoryGroup = (catId: string, group: PrintGroup) => {
    setSavedGroupMap((prev) => ({ ...prev, [catId]: group }));
  };

  const resetCategoryGroups = () => {
    setSavedGroupMap({});
  };

  const foodCategories = useMemo(
    () => usedCategories.filter((c) => (savedGroupMap[c.id] || inferCategoryGroup(c.name)) === 'food'),
    [usedCategories, savedGroupMap]
  );

  const drinkCategories = useMemo(
    () => usedCategories.filter((c) => (savedGroupMap[c.id] || inferCategoryGroup(c.name)) === 'drink'),
    [usedCategories, savedGroupMap]
  );

  const foodCount = foodCategories.reduce((sum, c) => sum + c.items.length, 0);
  const drinkCount = drinkCategories.reduce((sum, c) => sum + c.items.length, 0);

  const getSupplierName = (id: string | null) => {
    if (!id) return '-';
    return suppliers.find((s) => s.id === id)?.name || '-';
  };

  const sectionsToExport = useMemo(() => {
    const sections: {
      key: 'food' | 'drink';
      title: string;
      badge: string;
      categories: { id: string; name: string; items: Ingredient[] }[];
      totalItems: number;
    }[] = [];

    if ((targetScope === 'both' || targetScope === 'food') && foodCategories.length > 0) {
      sections.push({
        key: 'food',
        title: 'フード 棚卸記入表',
        badge: 'FOOD',
        categories: foodCategories,
        totalItems: foodCount,
      });
    }

    if ((targetScope === 'both' || targetScope === 'drink') && drinkCategories.length > 0) {
      sections.push({
        key: 'drink',
        title: 'ドリンク 棚卸記入表',
        badge: 'DRINK',
        categories: drinkCategories,
        totalItems: drinkCount,
      });
    }

    return sections;
  }, [targetScope, foodCategories, drinkCategories, foodCount, drinkCount]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handlePrint = () => {
    if (sectionsToExport.length === 0) {
      alert('出力対象となる品目がありません。区分・カテゴリ設定を確認してください。');
      return;
    }

    const printedAt = new Date().toLocaleDateString('ja-JP');

    const renderTableHead = () => `
      <thead>
        <tr>
          <th class="col-no">No</th>
          <th class="col-name">品名</th>
          <th class="col-supplier">発注先</th>
          ${showPurchaseSpec ? '<th class="col-spec">規格・単位</th>' : ''}
          ${showPreviousStock ? '<th class="col-prev">前回在庫</th>' : ''}
          <th class="col-qty">実在庫数（記入欄）</th>
          <th class="col-memo">備考・メモ</th>
        </tr>
      </thead>
    `;

    const colCount = 5 + (showPurchaseSpec ? 1 : 0) + (showPreviousStock ? 1 : 0);

    const renderCategoryBlock = (
      cat: { id: string; name: string; items: Ingredient[] },
      catIndex: number,
      sectionNoStart: number,
      sectionBadge: string
    ) => {
      const itemRows = cat.items
        .map((ing, idx) => {
          const no = sectionNoStart + idx + 1;
          const inactiveTag = ing.status === 'inactive' ? ' <span class="tag-inactive">停止中</span>' : '';
          const specText = `${ing.purchaseQuantity} ${ing.purchaseUnit}`;
          const unitHint = ing.purchaseUnit;

          return `
            <tr class="item-row">
              <td class="c col-no">${no}</td>
              <td class="col-name"><strong>${escapeHtml(ing.name)}</strong>${inactiveTag}</td>
              <td class="col-supplier">${escapeHtml(getSupplierName(ing.supplierId))}</td>
              ${showPurchaseSpec ? `<td class="r col-spec">${escapeHtml(specText)}</td>` : ''}
              ${showPreviousStock ? `<td class="r col-prev">${ing.stockQuantity}</td>` : ''}
              <td class="col-qty write-cell"><span class="unit-hint">${escapeHtml(unitHint)}</span></td>
              <td class="col-memo write-cell"></td>
            </tr>
          `;
        })
        .join('');

      const blankRows = Array.from({ length: blankRowsPerCategory })
        .map(
          () => `
            <tr class="blank-row">
              <td class="c col-no"></td>
              <td class="col-name write-cell"></td>
              <td class="col-supplier write-cell"></td>
              ${showPurchaseSpec ? '<td class="col-spec write-cell"></td>' : ''}
              ${showPreviousStock ? '<td class="col-prev write-cell"></td>' : ''}
              <td class="col-qty write-cell"></td>
              <td class="col-memo write-cell"></td>
            </tr>
          `
        )
        .join('');

      if (pageBreakByCategory) {
        return `
          <div class="category-page ${catIndex > 0 ? 'page-break' : ''}">
            <div class="category-banner">
              <span class="cat-title">[${sectionBadge}] ${escapeHtml(cat.name)}</span>
              <span class="cat-count">${escapeHtml(periodLabel)} ／ ${cat.items.length} 品目</span>
            </div>
            <table>
              ${renderTableHead()}
              <tbody>
                ${itemRows}
                ${blankRows}
              </tbody>
            </table>
          </div>
        `;
      }

      return `
        <tbody class="category-group">
          <tr class="category-header-row">
            <td colspan="${colCount}">
              <div class="category-header-inner">
                <span class="cat-title">${escapeHtml(cat.name)}</span>
                <span class="cat-count">${cat.items.length} 品目</span>
              </div>
            </td>
          </tr>
          ${itemRows}
          ${blankRows}
        </tbody>
      `;
    };

    const sectionsHtml = sectionsToExport
      .map((sec, secIdx) => {
        let runningNo = 0;
        const bodyContent = pageBreakByCategory
          ? sec.categories
              .map((cat, catIdx) => {
                const html = renderCategoryBlock(cat, catIdx, runningNo, sec.badge);
                runningNo += cat.items.length;
                return html;
              })
              .join('')
          : `
            <table>
              ${renderTableHead()}
              ${sec.categories
                .map((cat, catIdx) => {
                  const html = renderCategoryBlock(cat, catIdx, runningNo, sec.badge);
                  runningNo += cat.items.length;
                  return html;
                })
                .join('')}
            </table>
          `;

        return `
          <section class="sheet-section ${secIdx > 0 ? 'page-break' : ''}">
            <header class="sheet-header">
              <div class="title-area">
                <span class="section-badge badge-${sec.key}">${sec.badge}</span>
                <div>
                  <h1>${escapeHtml(sec.title)}</h1>
                  <div class="sub-info">${escapeHtml(periodLabel)} &nbsp;／&nbsp; 全 ${sec.categories.length} カテゴリ・${sec.totalItems} 品目（出力日: ${printedAt}）</div>
                </div>
              </div>
              <div class="sign-boxes">
                <div class="sign-box">
                  <span class="sign-label">実施日</span>
                  <span class="sign-line">&emsp;&emsp;年&emsp;月&emsp;日</span>
                </div>
                <div class="sign-box">
                  <span class="sign-label">記入者</span>
                  <span class="sign-line"></span>
                </div>
                <div class="sign-box">
                  <span class="sign-label">確認者</span>
                  <span class="sign-line"></span>
                </div>
              </div>
            </header>
            <div class="instruction-bar">
              ※ 実在庫数は「規格・単位」を基準に記入してください（開封済み・半端は小数または備考欄にメモ）。リストにない商品はカテゴリ末尾の空欄へ追記してください。
            </div>
            ${bodyContent}
          </section>
        `;
      })
      .join('');

    const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <title>棚卸記入表（${escapeHtml(periodLabel)}）</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 9mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      font-family: "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", "Meiryo", sans-serif;
      color: #111;
      background: #fff;
      margin: 0;
      font-size: 9pt;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      background: #1e293b;
      color: #fff;
      padding: 10px 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 13px;
    }
    .toolbar-actions {
      display: flex;
      gap: 8px;
    }
    .toolbar button {
      border: none;
      border-radius: 6px;
      padding: 7px 14px;
      font-weight: 700;
      cursor: pointer;
      font-size: 13px;
    }
    .btn-print {
      background: #3b82f6;
      color: #fff;
    }
    .btn-close {
      background: #475569;
      color: #fff;
    }
    .page-wrapper {
      max-width: 210mm;
      margin: 0 auto;
      padding: 10px;
    }
    .page-break {
      page-break-before: always;
      break-before: page;
    }
    .sheet-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
      border-bottom: 2.5px solid #111;
      padding-bottom: 6px;
      margin-bottom: 6px;
    }
    .title-area {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .section-badge {
      display: inline-block;
      padding: 4px 10px;
      font-size: 10pt;
      font-weight: 800;
      letter-spacing: 0.08em;
      border-radius: 4px;
      color: #fff;
    }
    .badge-food {
      background: #111;
    }
    .badge-drink {
      background: #334155;
      border: 1.5px solid #111;
    }
    h1 {
      font-size: 14.5pt;
      margin: 0;
      letter-spacing: 0.03em;
    }
    .sub-info {
      font-size: 8pt;
      color: #444;
      margin-top: 2px;
    }
    .sign-boxes {
      display: flex;
      gap: 8px;
      flex-shrink: 0;
    }
    .sign-box {
      border: 1px solid #444;
      padding: 2px 6px;
      min-width: 82px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      height: 32px;
    }
    .sign-box:first-child {
      min-width: 112px;
    }
    .sign-label {
      font-size: 7pt;
      color: #555;
      font-weight: 700;
    }
    .sign-line {
      font-size: 8pt;
      text-align: right;
      color: #333;
    }
    .instruction-bar {
      font-size: 7.5pt;
      color: #333;
      background: #f3f4f6;
      border: 1px solid #d1d5db;
      padding: 4px 8px;
      margin-bottom: 8px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    th, td {
      border: 1px solid #444;
      padding: 4.5px 6px;
      vertical-align: middle;
      word-wrap: break-word;
    }
    th {
      background: #e5e7eb;
      font-weight: 700;
      font-size: 8.5pt;
      text-align: center;
    }
    .category-header-row {
      page-break-after: avoid;
      break-after: avoid;
    }
    .category-header-row td {
      background: #d1d5db;
      border-top: 2px solid #111;
      border-bottom: 1.5px solid #111;
      padding: 4px 8px;
    }
    .category-header-inner,
    .category-banner {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .category-banner {
      background: #d1d5db;
      border: 1.5px solid #111;
      border-bottom: none;
      padding: 5px 8px;
    }
    .cat-title {
      font-size: 10pt;
      font-weight: 800;
      color: #000;
    }
    .cat-count {
      font-size: 8pt;
      font-weight: 600;
      color: #333;
    }
    .item-row td {
      height: 24px;
    }
    .item-row:nth-child(even) td:not(.write-cell) {
      background: #f9fafb;
    }
    .blank-row td {
      height: 24px;
    }
    .write-cell {
      background: #fff !important;
      position: relative;
    }
    .unit-hint {
      display: block;
      text-align: right;
      color: #9ca3af;
      font-size: 8pt;
      user-select: none;
    }
    .tag-inactive {
      display: inline-block;
      margin-left: 4px;
      padding: 0 4px;
      font-size: 7pt;
      border: 1px solid #888;
      color: #555;
      border-radius: 3px;
    }
    .c { text-align: center; }
    .r { text-align: right; white-space: nowrap; }
    .col-no { width: 5.5%; }
    .col-name { width: 31%; }
    .col-supplier { width: 13.5%; font-size: 8pt; }
    .col-spec { width: 12.5%; font-size: 8.5pt; }
    .col-prev { width: 8.5%; color: #555; font-size: 8.5pt; }
    .col-qty { width: 16%; }
    .col-memo { width: auto; }

    @media print {
      .toolbar {
        display: none !important;
      }
      .page-wrapper {
        max-width: none;
        padding: 0;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div>棚卸記入表プレビュー（A4縦・${escapeHtml(periodLabel)}）</div>
    <div class="toolbar-actions">
      <button class="btn-print" onclick="window.print()">印刷 / PDF保存</button>
      <button class="btn-close" onclick="window.close()">閉じる</button>
    </div>
  </div>
  <div class="page-wrapper">
    ${sectionsHtml}
  </div>
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 250);
    };
  </script>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) {
      alert('ポップアップがブロックされました。ブラウザのポップアップを許可してから再度お試しください。');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  const handleExportCsv = () => {
    if (sectionsToExport.length === 0) {
      alert('出力対象となる品目がありません。区分・カテゴリ設定を確認してください。');
      return;
    }

    const headers = [
      '区分',
      'カテゴリ',
      'No',
      '品名',
      '発注先',
      ...(showPurchaseSpec ? ['仕入容量', '単位'] : []),
      ...(showPreviousStock ? ['前回在庫'] : []),
      '実在庫数',
      '備考',
    ];

    const lines: string[] = [headers.map(escapeCsv).join(',')];

    sectionsToExport.forEach((sec) => {
      const sectionLabel = sec.key === 'food' ? 'フード' : 'ドリンク';
      let no = 0;

      sec.categories.forEach((cat) => {
        cat.items.forEach((ing) => {
          no += 1;
          const row: (string | number)[] = [
            sectionLabel,
            cat.name,
            no,
            ing.name,
            getSupplierName(ing.supplierId),
            ...(showPurchaseSpec ? [ing.purchaseQuantity, ing.purchaseUnit] : []),
            ...(showPreviousStock ? [ing.stockQuantity] : []),
            '',
            '',
          ];
          lines.push(row.map(escapeCsv).join(','));
        });

        for (let i = 0; i < blankRowsPerCategory; i++) {
          const blankRow: (string | number)[] = [
            sectionLabel,
            cat.name,
            '',
            '',
            '',
            ...(showPurchaseSpec ? ['', ''] : []),
            ...(showPreviousStock ? [''] : []),
            '',
            '',
          ];
          lines.push(blankRow.map(escapeCsv).join(','));
        }
      });
    });

    const bom = '\uFEFF';
    const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const scopeSuffix = targetScope === 'both' ? 'フード_ドリンク' : targetScope === 'food' ? 'フード' : 'ドリンク';
    a.download = `棚卸記入表_${scopeSuffix}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return createPortal(
    <div
      className="no-print"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(2, 6, 23, 0.78)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        className="glass-panel"
        style={{
          width: '100%',
          maxWidth: '780px',
          maxHeight: '90vh',
          overflowY: 'auto',
          margin: 0,
          background: 'rgba(15, 23, 42, 0.97)',
          border: '1px solid rgba(148, 163, 184, 0.25)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            marginBottom: '20px',
            paddingBottom: '14px',
            borderBottom: '1px solid var(--panel-border)',
          }}
        >
          <div>
            <h3 style={{ fontSize: '1.3rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Printer size={20} color="var(--primary)" />
              棚卸記入表 出力設定（スタッフ記入用）
            </h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '4px' }}>
              フード・ドリンクを別シートに分け、さらにカテゴリ別に整理した紙ベース記入用の棚卸表を出力します
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: '4px',
            }}
            aria-label="閉じる"
          >
            <X size={20} />
          </button>
        </div>

        {/* 出力対象 & 対象年月 */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '16px',
            marginBottom: '20px',
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>
              出力する区分
            </label>
            <div style={{ display: 'flex', gap: '6px' }}>
              {(
                [
                  { value: 'both', label: '両方（別シート）' },
                  { value: 'food', label: 'フードのみ' },
                  { value: 'drink', label: 'ドリンクのみ' },
                ] as { value: TargetScope; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTargetScope(opt.value)}
                  className={targetScope === opt.value ? 'btn btn-primary' : 'btn btn-secondary'}
                  style={{ flex: 1, padding: '8px 10px', fontSize: '0.82rem' }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>
              ヘッダー表記（対象年月など）
            </label>
            <input
              type="text"
              className="input-control"
              value={periodLabel}
              onChange={(e) => setPeriodLabel(e.target.value)}
              placeholder="例: 2026年12月度"
            />
          </div>
        </div>

        {/* フード / ドリンク 振り分けサマリー */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '12px',
            marginBottom: '16px',
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: 'rgba(16, 185, 129, 0.08)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#34d399' }}>
              <Utensils size={16} /> フード
            </div>
            <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>
              {foodCategories.length} カテゴリ / {foodCount} 品目
            </div>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: 'rgba(59, 130, 246, 0.1)',
              border: '1px solid rgba(59, 130, 246, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#60a5fa' }}>
              <Wine size={16} /> ドリンク
            </div>
            <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>
              {drinkCategories.length} カテゴリ / {drinkCount} 品目
            </div>
          </div>
        </div>

        {/* カテゴリ振り分け設定 */}
        <div
          style={{
            marginBottom: '20px',
            border: '1px solid var(--panel-border)',
            borderRadius: '10px',
            padding: '14px',
            background: 'rgba(255, 255, 255, 0.02)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '10px',
            }}
          >
            <div>
              <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>カテゴリ別の振り分け（フード / ドリンク / 除外）</span>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginLeft: '8px' }}>
                ※設定は自動保存されます
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={resetCategoryGroups}
              style={{ padding: '4px 10px', fontSize: '0.78rem' }}
            >
              <RotateCcw size={13} /> 自動判定に戻す
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
              gap: '8px',
              maxHeight: '220px',
              overflowY: 'auto',
              paddingRight: '4px',
            }}
          >
            {usedCategories.length === 0 ? (
              <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', padding: '8px' }}>
                対象となる食材がありません。
              </div>
            ) : (
              usedCategories.map((cat) => {
                const currentGroup = getCategoryGroup(cat.id, cat.name);
                return (
                  <div
                    key={cat.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      background: 'rgba(15, 23, 42, 0.7)',
                      border: '1px solid var(--panel-border)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '0.86rem',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={cat.name}
                      >
                        {cat.name}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{cat.items.length} 品目</div>
                    </div>

                    <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                      {(
                        [
                          { key: 'food', label: 'フード', activeBg: 'rgba(16, 185, 129, 0.25)', activeColor: '#34d399' },
                          { key: 'drink', label: 'ドリンク', activeBg: 'rgba(59, 130, 246, 0.25)', activeColor: '#60a5fa' },
                          { key: 'exclude', label: '除外', activeBg: 'rgba(148, 163, 184, 0.2)', activeColor: '#cbd5e1' },
                        ] as { key: PrintGroup; label: string; activeBg: string; activeColor: string }[]
                      ).map((btn) => {
                        const isActive = currentGroup === btn.key;
                        return (
                          <button
                            key={btn.key}
                            type="button"
                            onClick={() => setCategoryGroup(cat.id, btn.key)}
                            style={{
                              border: isActive ? `1px solid ${btn.activeColor}` : '1px solid rgba(255,255,255,0.08)',
                              background: isActive ? btn.activeBg : 'transparent',
                              color: isActive ? btn.activeColor : 'var(--text-muted)',
                              borderRadius: '6px',
                              padding: '4px 8px',
                              fontSize: '0.75rem',
                              fontWeight: isActive ? 700 : 500,
                              cursor: 'pointer',
                            }}
                          >
                            {btn.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* レイアウトオプション */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '12px',
            marginBottom: '24px',
            padding: '14px',
            borderRadius: '10px',
            background: 'rgba(255, 255, 255, 0.02)',
            border: '1px solid var(--panel-border)',
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.86rem' }}>
            <input
              type="checkbox"
              checked={showPurchaseSpec}
              onChange={(e) => setShowPurchaseSpec(e.target.checked)}
            />
            規格・仕入単位を表示する
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.86rem' }}>
            <input
              type="checkbox"
              checked={showPreviousStock}
              onChange={(e) => setShowPreviousStock(e.target.checked)}
            />
            前回在庫数を参考表示する
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.86rem' }}>
            <input
              type="checkbox"
              checked={pageBreakByCategory}
              onChange={(e) => setPageBreakByCategory(e.target.checked)}
            />
            カテゴリごとに改ページする
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.86rem' }}>
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            停止中の品目も含める
          </label>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem' }}>
            <span style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>カテゴリ内並び順:</span>
            <select
              className="input-control"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              style={{ padding: '6px 10px', fontSize: '0.84rem' }}
            >
              <option value="default">登録・表示順</option>
              <option value="name">品名 50音順</option>
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem' }}>
            <span style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>追記用の空欄行:</span>
            <select
              className="input-control"
              value={blankRowsPerCategory}
              onChange={(e) => setBlankRowsPerCategory(Number(e.target.value))}
              style={{ padding: '6px 10px', fontSize: '0.84rem' }}
            >
              <option value={0}>なし（0行）</option>
              <option value={1}>各カテゴリ 1行</option>
              <option value={2}>各カテゴリ 2行</option>
              <option value={3}>各カテゴリ 3行</option>
              <option value={5}>各カテゴリ 5行</option>
            </select>
          </div>
        </div>

        {/* フッターボタン */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            キャンセル
          </button>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleExportCsv}
              disabled={sectionsToExport.length === 0}
            >
              <Download size={16} /> CSV出力 (Excel用)
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handlePrint}
              disabled={sectionsToExport.length === 0}
            >
              <Printer size={16} /> 棚卸記入表を印刷 / PDF保存 (A4)
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default InventoryPrintModal;
