import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import EmployeesGrid from "./EmployeesGrid";
import EmployeeDrawer from "./EmployeeDrawer";
import RingGroups from "./RingGroups";
import { useLang } from "./i18n";
import { buildHaystack, matchHaystack } from "./translit";
import { BuildingIcon, SearchIcon, FolderIcon, TeamIcon, UserIcon } from "./icons";

function buildTree(data, path = []) {
  return Object.entries(data || {})
    .map(([key, val]) => {
      if (key === "__employees__") return null;
      const children = buildTree(val, [...path, key]);
      const fullKey = [...path, key].join("/");
      return {
        title: key,
        key: fullKey,
        children: children && children.length > 0 ? children : undefined,
        __raw: key,
      };
    })
    .filter(Boolean);
}

function filterTree(nodes, query) {
  if (!query) return nodes;
  return nodes
    .map((n) => {
      const hs = buildHaystack(n.__raw || n.title || "");
      const selfMatch = matchHaystack(hs, query);
      const filteredChildren = n.children ? filterTree(n.children, query) : undefined;
      if (selfMatch || (filteredChildren && filteredChildren.length > 0)) {
        return { ...n, children: filteredChildren };
      }
      return null;
    })
    .filter(Boolean);
}

function collectKeys(nodes, acc = []) {
  for (const n of nodes || []) {
    acc.push(n.key);
    if (n.children) collectKeys(n.children, acc);
  }
  return acc;
}

const DEFAULT_EXPAND_DEPTH = 2;
function defaultExpandedTo(nodes, depth, acc = [], currentDepth = 0) {
  if (currentDepth >= depth) return acc;
  for (const n of nodes || []) {
    acc.push(n.key);
    if (n.children) defaultExpandedTo(n.children, depth, acc, currentDepth + 1);
  }
  return acc;
}

function BranchTreeNode({ node, depth, expanded, selectedKey, onToggle, onSelect }) {
  const hasKids = !!node.children?.length;
  const isExpanded = expanded.has(node.key);
  const isSelected = selectedKey === node.key;

  return (
    <>
      <button
        type="button"
        className={`ab-treeRow ${isSelected ? "is-selected" : ""}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={() => onSelect(node.key)}
        title={node.title}
      >
        <span
          className={`ab-treeChev ${hasKids ? "has-kids" : "is-leaf"}`}
          onClick={(e) => {
            if (!hasKids) return;
            e.stopPropagation();
            onToggle(node.key);
          }}
        >
          {hasKids ? (isExpanded ? "▾" : "▸") : ""}
        </span>
        <span className="ab-treeIcon">
          <BuildingIcon size={13} />
        </span>
        <span className="ab-treeLabel">{node.title}</span>
      </button>
      {hasKids && isExpanded && (
        <div className="ab-treeChildren">
          {node.children.map((c) => (
            <BranchTreeNode
              key={c.key}
              node={c}
              depth={depth + 1}
              expanded={expanded}
              selectedKey={selectedKey}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </>
  );
}

function BranchTree({ data, expandedKeys, selectedKey, onToggle, onSelect }) {
  const expanded = useMemo(() => new Set(expandedKeys), [expandedKeys]);
  return (
    <div className="ab-tree">
      {data.map((n) => (
        <BranchTreeNode
          key={n.key}
          node={n}
          depth={0}
          expanded={expanded}
          selectedKey={selectedKey}
          onToggle={onToggle}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

export default function DirectoryView() {
  const { t } = useLang();

  const [treeRaw, setTreeRaw] = useState([]);
  const [allEmployees, setAllEmployees] = useState([]);
  const [ringGroups, setRingGroups] = useState([]);
  const [centerView, setCenterView] = useState("people"); // people | groups
  const [loading, setLoading] = useState(true);

  const [treeQuery, setTreeQuery] = useState("");
  const [deptQuery, setDeptQuery] = useState("");
  const [sectionQuery, setSectionQuery] = useState("");

  const [selectedOU, setSelectedOU] = useState("");
  const [selectedDeptKey, setSelectedDeptKey] = useState("__all__");
  const [selectedSection, setSelectedSection] = useState("");

  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [empOpen, setEmpOpen] = useState(false);

  const [expandedKeys, setExpandedKeys] = useState([]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [ouRes, empRes, rgRes] = await Promise.all([
          axios.get("/api/ou-tree/"),
          axios.get("/api/employees/"),
          axios.get("/api/ring-groups/").catch(() => ({ data: [] })),
        ]);
        if (cancelled) return;
        const tree = buildTree(ouRes.data);
        setTreeRaw(tree);
        setAllEmployees(Array.isArray(empRes.data) ? empRes.data : []);
        setRingGroups(Array.isArray(rgRes.data) ? rgRes.data : []);
        setExpandedKeys(defaultExpandedTo(tree, DEFAULT_EXPAND_DEPTH));
      } catch (e) {
        if (!cancelled) {
          setTreeRaw([]);
          setAllEmployees([]);
          setRingGroups([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  const treeData = useMemo(() => (treeQuery ? filterTree(treeRaw, treeQuery) : treeRaw), [treeRaw, treeQuery]);
  useEffect(() => { if (treeQuery) setExpandedKeys(collectKeys(treeData)); }, [treeData, treeQuery]);

  /* Departments — already canonicalized by the API, here we just count */
  const deptOptions = useMemo(() => {
    const counts = {};
    allEmployees.forEach((e) => {
      if (e.department) counts[e.department] = (counts[e.department] || 0) + 1;
    });
    const list = Object.keys(counts).map((d) => ({
      key: d, label: d, count: counts[d], haystack: buildHaystack(d),
    }));
    list.sort((a, b) => a.label.localeCompare(b.label, "ru"));
    return [
      { key: "__all__", label: t("all"), count: allEmployees.length, haystack: "" },
      ...list,
    ];
  }, [allEmployees, t]);

  const deptsFiltered = useMemo(() => {
    if (!deptQuery) return deptOptions;
    return deptOptions.filter((d) =>
      d.key === "__all__" ? false : matchHaystack(d.haystack, deptQuery)
    );
  }, [deptOptions, deptQuery]);

  /* Sections — derived from API field `section` */
  const sectionOptions = useMemo(() => {
    const counts = {};
    allEmployees.forEach((e) => {
      const s = (e.section || "").trim();
      if (!s) return;
      counts[s] = (counts[s] || 0) + 1;
    });
    const list = Object.keys(counts).map((s) => ({
      key: s, label: s, count: counts[s], haystack: buildHaystack(s),
    }));
    list.sort((a, b) => a.label.localeCompare(b.label, "ru"));
    return list;
  }, [allEmployees]);

  const sectionsFiltered = useMemo(() => {
    if (!sectionQuery) return sectionOptions;
    return sectionOptions.filter((s) => matchHaystack(s.haystack, sectionQuery));
  }, [sectionOptions, sectionQuery]);

  /* Visible employees: OU + dept + section filters compose */
  const displayedEmployees = useMemo(() => {
    let res = allEmployees;
    if (selectedOU) res = res.filter((e) => e.ou_path && e.ou_path.startsWith(selectedOU));
    if (selectedDeptKey !== "__all__") res = res.filter((e) => e.department === selectedDeptKey);
    if (selectedSection) res = res.filter((e) => e.section === selectedSection);
    return res;
  }, [allEmployees, selectedOU, selectedDeptKey, selectedSection]);

  const selectedDeptLabel = useMemo(() => {
    if (selectedSection) return selectedSection;
    if (selectedDeptKey === "__all__") return t("all");
    return selectedDeptKey;
  }, [selectedDeptKey, selectedSection, t]);

  const onPickDepartment = (key) => {
    setSelectedOU("");
    setSelectedSection("");
    setSelectedDeptKey(key || "__all__");
  };

  const onPickSection = (key) => {
    setSelectedSection((cur) => (cur === key ? "" : key));
  };

  const onPickEmployee = (emp) => { setSelectedEmployee(emp); setEmpOpen(true); };
  const onPickColleague = (emp) => { setSelectedEmployee(emp); };

  // Ring-group members carry only a brief employee record; open the drawer with
  // the full directory entry (email, manager, colleagues) when we can find it.
  const onPickRingMember = (brief) => {
    const full = allEmployees.find((e) => e.id === brief.id) || brief;
    onPickEmployee(full);
  };

  return (
    <div className="ab-layoutWide">
      {/* LEFT: branch tree */}
      <aside className="ab-panel ab-sidebar">
        <div className="ab-panelTitle">
          <BuildingIcon size={14} />
          {t("structure")}
        </div>

        <div className="ab-deptSearch">
          <div className="ab-input">
            <SearchIcon size={16} />
            <input
              value={treeQuery}
              onChange={(e) => setTreeQuery(e.target.value)}
              placeholder={t("searchTreeBranch")}
            />
          </div>
        </div>

        <div className="ab-scrollArea">
          {loading ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="ab-skel-card" style={{ height: 28 }} />
              ))}
            </div>
          ) : treeData.length === 0 ? (
            <div className="ab-empty" style={{ padding: "30px 10px" }}>
              <div className="ab-emptyIcon"><FolderIcon size={28} /></div>
              <div className="ab-emptyHint">{t("nothing")}</div>
            </div>
          ) : (
            <BranchTree
              data={treeData}
              expandedKeys={expandedKeys}
              selectedKey={selectedOU}
              onToggle={(key) => {
                setExpandedKeys((prev) =>
                  prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
                );
              }}
              onSelect={(key) => {
                const next = selectedOU === key ? "" : key;
                setSelectedOU(next);
                setSelectedDeptKey("__all__");
                setSelectedSection("");
              }}
            />
          )}
        </div>
      </aside>

      {/* CENTER */}
      <section className="ab-panel ab-contentWide">
        {ringGroups.length > 0 && (
          <div className="ab-viewToggle">
            <button
              type="button"
              className={centerView === "people" ? "is-active" : ""}
              onClick={() => setCenterView("people")}
            >
              <UserIcon size={14} /> {t("viewPeople")}
            </button>
            <button
              type="button"
              className={centerView === "groups" ? "is-active" : ""}
              onClick={() => setCenterView("groups")}
            >
              <TeamIcon size={14} /> {t("viewGroups")}
              <span className="ab-vt-badge">{ringGroups.length}</span>
            </button>
          </div>
        )}

        {centerView === "groups" && ringGroups.length > 0 ? (
          <RingGroups
            groups={ringGroups}
            loading={loading}
            onPickEmployee={onPickRingMember}
          />
        ) : (
          <EmployeesGrid
            loading={loading}
            data={displayedEmployees}
            allEmployees={allEmployees}
            departments={deptOptions}
            selectedDeptKey={selectedDeptKey}
            selectedDeptLabel={selectedDeptLabel}
            onPickDepartment={onPickDepartment}
            onPickEmployee={onPickEmployee}
          />
        )}
      </section>

      {/* RIGHT — split: depts top, sections bottom */}
      <aside className="ab-panel ab-rightbarSlim">
        <div className="ab-rightHalf">
          <div className="ab-panelTitle">
            <TeamIcon size={14} />
            {t("departments")}
            <span className="ab-rightCount">{deptOptions.length - 1}</span>
          </div>

          <div className="ab-deptSearch">
            <div className="ab-input">
              <SearchIcon size={14} />
              <input
                value={deptQuery}
                onChange={(e) => setDeptQuery(e.target.value)}
                placeholder={t("searchDept")}
              />
            </div>
          </div>

          <div className="ab-deptList">
            {!deptQuery && deptOptions[0] && (
              <button
                type="button"
                className={`ab-deptItem ${selectedDeptKey === "__all__" ? "is-active" : ""}`}
                onClick={() => onPickDepartment("__all__")}
              >
                <span className="ab-deptIcon"><TeamIcon size={14} /></span>
                <span className="ab-deptName">{t("all")}</span>
                <span className="ab-deptCount">{deptOptions[0].count}</span>
              </button>
            )}

            {deptsFiltered
              .filter((d) => d.key !== "__all__")
              .map((d) => (
                <button
                  key={d.key}
                  type="button"
                  className={`ab-deptItem ${selectedDeptKey === d.key ? "is-active" : ""}`}
                  onClick={() => onPickDepartment(d.key)}
                  title={d.label}
                >
                  <span className="ab-deptIcon"><BuildingIcon size={14} /></span>
                  <span className="ab-deptName">{d.label}</span>
                  <span className="ab-deptCount">{d.count}</span>
                </button>
              ))}

            {deptQuery && deptsFiltered.filter((d) => d.key !== "__all__").length === 0 && (
              <div className="ab-empty" style={{ padding: "20px 10px" }}>
                <div className="ab-emptyHint">{t("nothing")}</div>
              </div>
            )}
          </div>
        </div>

        <div className="ab-rightDivider" />

        <div className="ab-rightHalf">
          <div className="ab-panelTitle">
            <UserIcon size={14} />
            {t("sectionPlural")}
            <span className="ab-rightCount">{sectionOptions.length}</span>
          </div>

          <div className="ab-deptSearch">
            <div className="ab-input">
              <SearchIcon size={14} />
              <input
                value={sectionQuery}
                onChange={(e) => setSectionQuery(e.target.value)}
                placeholder={t("sectionFilter")}
              />
            </div>
          </div>

          <div className="ab-deptList">
            {sectionsFiltered.length === 0 ? (
              <div className="ab-empty" style={{ padding: "20px 10px" }}>
                <div className="ab-emptyHint">
                  {sectionQuery ? t("nothing") : t("sectionEmpty")}
                </div>
              </div>
            ) : (
              sectionsFiltered.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={`ab-deptItem ${selectedSection === s.key ? "is-active" : ""}`}
                  onClick={() => onPickSection(s.key)}
                  title={s.label}
                >
                  <span className="ab-deptIcon"><UserIcon size={14} /></span>
                  <span className="ab-deptName">{s.label}</span>
                  <span className="ab-deptCount">{s.count}</span>
                </button>
              ))
            )}
          </div>
        </div>
      </aside>

      <EmployeeDrawer
        open={empOpen}
        employee={selectedEmployee}
        allEmployees={allEmployees}
        onClose={() => setEmpOpen(false)}
        onPickEmployee={onPickColleague}
      />
    </div>
  );
}
