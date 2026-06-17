import React, { useEffect, useMemo, useState } from "react";
import { Table, Tag, Input } from "antd";

const columns = [
  { title: "ФИО", dataIndex: "name", key: "name" },
  { title: "Внутренний номер", dataIndex: "phone", key: "phone" },
  { title: "IP Телефония", dataIndex: "phone", key: "phone" },
  { title: "Почта", dataIndex: "email", key: "email" },
  { title: "Должность", dataIndex: "title", key: "title" },
  { title: "Отдел", dataIndex: "department", key: "department" },
  {
    title: "Статус",
    dataIndex: "is_enabled",
    key: "is_enabled",
    render: (is_enabled) =>
      is_enabled ? (
        <Tag className="ab-tag ab-tag--ok">Активен</Tag>
      ) : (
        <Tag className="ab-tag ab-tag--bad">Отключен</Tag>
      ),
  },
];

const EmployeesTable = ({ data }) => {
  const [search, setSearch] = useState("");

  useEffect(() => {
    // сброс поиска можно не делать, но иногда удобно:
    // setSearch("");
  }, [data]);

  const filtered = useMemo(() => {
    if (!search) return data;
    const q = search.toLowerCase();
    return data.filter(
      (item) =>
        (item.name && item.name.toLowerCase().includes(q)) ||
        (item.phone && item.phone.toLowerCase().includes(q)) ||
        (item.mobile && item.mobile.toLowerCase().includes(q)) ||
        (item.email && item.email.toLowerCase().includes(q)) ||
        (item.title && item.title.toLowerCase().includes(q)) ||
        (item.department && item.department.toLowerCase().includes(q))
    );
  }, [search, data]);

  return (
    <div className="ab-tableArea">
      <div className="ab-searchRow">
        <Input
          className="ab-search"
          placeholder="Поиск по всем полям (ФИО, номер, отдел, должность...)"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          allowClear
        />
        <div className="ab-kpi">
          <span className="ab-kpiLabel">Найдено</span>
          <span className="ab-kpiValue">{filtered.length}</span>
        </div>
      </div>

      <Table
        columns={columns}
        dataSource={filtered}
        rowKey={(row) => row.email || `${row.name}-${row.phone}-${row.mobile}`}
        pagination={{ pageSize: 20, showSizeChanger: false }}
      />
    </div>
  );
};

export default EmployeesTable;