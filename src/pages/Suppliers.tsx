import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useOperations } from "../hooks/useOperations";
import { json, useClient } from "../lib/api";
import { ops, query } from "../lib/operations";
import type { Page } from "../lib/operations";
import { purchasingAccess } from "../lib/purchasing";
import type { Supplier } from "../lib/purchasing";
import { SupplierLedger } from "../components/SupplierLedger";
import { ErrorBox, Loading, Modal, PageTitle } from "../components/ui";
import { ModuleOff } from "../components/ModuleOff";

export function SuppliersPage() {
  const o = useOperations();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const [ledger, setLedger] = useState<Supplier | null>(null);
  const access = purchasingAccess(o.setup.data, o.business.permissions);
  const list = useQuery({
    queryKey: ["suppliers", o.business.tenant.public_id, searchTerm, page],
    queryFn: ({ signal }) =>
      ops<Page<Supplier>>("suppliers?" + query({ q: searchTerm, page }), {
        signal,
      }),
    enabled: access.list,
  });
  if (o.setup.error) return <ErrorBox error={o.setup.error} />;
  if (o.setup.isPending) return <Loading />;
  const business = {
    name: o.business.tenant.name,
    currency: o.business.tenant.currency,
    timezone: o.business.tenant.timezone,
  };
  return (
    <>
      <PageTitle
        title="Suppliers and what you owe them."
        description="Keep supplier details in one place, see the balance you owe each one, and record payments."
        action={
          access.manage ? (
            <button className="button" onClick={() => setEditing("new")}>
              <Plus size={17} />
              Add supplier
            </button>
          ) : undefined
        }
      />
      {!access.suppliers ? (
        <ModuleOff
          name="Suppliers"
          note="Suppliers keeps your supplier directory and payables."
        />
      ) : !access.list ? (
        <div className="alert" role="status">
          Your role does not include supplier or purchasing permissions. Ask
          the business owner for access.
        </div>
      ) : (
        <>
          <label className="mt">
            Search suppliers
            <input
              placeholder="Name, phone or email"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <ErrorBox error={list.error} />
          <section className="panel">
            {list.isPending ? (
              <Loading />
            ) : !list.data?.data.length ? (
              <div className="empty">
                <h3>
                  {searchTerm ? "No suppliers match." : "No suppliers yet."}
                </h3>
                <p>
                  Add the people and companies you buy stock from. Opening
                  balances can be entered from each supplier’s ledger.
                </p>
              </div>
            ) : (
              <>
                <div className="responsive-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Phone</th>
                        <th>Email</th>
                        <th className="num">We owe</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.data.data.map((s) => (
                        <tr key={s.public_id}>
                          <td>{s.name}</td>
                          <td>{s.phone ?? "—"}</td>
                          <td>{s.email ?? "—"}</td>
                          <td className="num">
                            {business.currency} {s.balance}
                          </td>
                          <td>
                            <div className="table-actions">
                              {access.pay && (
                                <button
                                  className="text-button"
                                  aria-label={`Open ledger for ${s.name}`}
                                  onClick={() => setLedger(s)}
                                >
                                  Open ledger
                                </button>
                              )}
                              {access.manage && (
                                <button
                                  className="text-button"
                                  aria-label={`Edit ${s.name}`}
                                  onClick={() => setEditing(s)}
                                >
                                  Edit
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pagination">
                  <button
                    className="button secondary"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </button>
                  <span>
                    Page {list.data.current_page ?? page} of{" "}
                    {list.data.last_page}
                  </span>
                  <button
                    className="button secondary"
                    disabled={page >= list.data.last_page}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              </>
            )}
          </section>
        </>
      )}
      <Modal
        open={!!editing}
        onOpenChange={(v) => {
          if (!v) setEditing(null);
        }}
        title={editing === "new" ? "Add a supplier" : "Edit supplier"}
        description="Contact details for the people and companies you buy stock from."
      >
        {editing && (
          <SupplierForm
            key={editing === "new" ? "new" : editing.public_id}
            supplier={editing === "new" ? null : editing}
            onSaved={() => {
              setEditing(null);
              client.invalidateQueries({ queryKey: ["suppliers"] });
            }}
          />
        )}
      </Modal>
      <Modal
        wide
        open={!!ledger}
        onOpenChange={(v) => {
          if (!v) setLedger(null);
        }}
        title={ledger ? `Supplier ledger · ${ledger.name}` : "Supplier ledger"}
        description="Goods received, payments made and adjustments for this supplier. Entries are permanent."
      >
        {ledger && o.setup.data && (
          <SupplierLedger
            key={ledger.public_id}
            supplier={ledger}
            setup={o.setup.data}
            business={business}
            canPay={access.pay}
            onChanged={() => {
              client.invalidateQueries({ queryKey: ["suppliers"] });
              client.invalidateQueries({ queryKey: ["supplier-ledger"] });
              // Cash payments change the open shift's expected cash.
              client.invalidateQueries({ queryKey: ["operations-bootstrap"] });
            }}
          />
        )}
      </Modal>
    </>
  );
}

function SupplierForm({
  supplier,
  onSaved,
}: {
  supplier: Supplier | null;
  onSaved: () => void;
}) {
  const notify = useClient((s) => s.notify);
  const lock = useRef(false);
  const save = useMutation({
    mutationFn: (body: Record<string, string | null>) =>
      ops<Supplier>(
        supplier ? `suppliers/${supplier.public_id}` : "suppliers",
        json(supplier ? "PUT" : "POST", body),
      ),
    onSuccess: (_r, body) => {
      notify(`${body.name} saved.`);
      onSaved();
    },
    onSettled: () => {
      lock.current = false;
    },
  });
  // The list row carries no address/notes; only send them when known or typed, so an
  // edit never blanks details the server already has.
  const knowsAddress = supplier?.address !== undefined;
  const knowsNotes = supplier?.notes !== undefined;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (lock.current) return;
        const f = new FormData(e.currentTarget);
        const text = (key: string) => String(f.get(key) ?? "").trim();
        const body: Record<string, string | null> = {
          name: text("name"),
          phone: text("phone") || null,
          email: text("email") || null,
        };
        if (!supplier || knowsAddress || text("address"))
          body.address = text("address") || null;
        if (!supplier || knowsNotes || text("notes"))
          body.notes = text("notes") || null;
        lock.current = true;
        save.mutate(body);
      }}
    >
      <ErrorBox error={save.error} />
      <label>
        Name
        <input
          name="name"
          required
          maxLength={150}
          defaultValue={supplier?.name ?? ""}
        />
      </label>
      <div className="form-grid">
        <label>
          Phone
          <input
            name="phone"
            type="tel"
            maxLength={40}
            defaultValue={supplier?.phone ?? ""}
          />
        </label>
        <label>
          Email
          <input
            name="email"
            type="email"
            maxLength={254}
            defaultValue={supplier?.email ?? ""}
          />
        </label>
      </div>
      <label>
        Address
        <input
          name="address"
          maxLength={255}
          defaultValue={supplier?.address ?? ""}
          placeholder={
            supplier && !knowsAddress ? "Leave blank to keep the saved one" : ""
          }
        />
      </label>
      <label>
        Notes
        <textarea
          name="notes"
          maxLength={3000}
          rows={3}
          defaultValue={supplier?.notes ?? ""}
          placeholder={
            supplier && !knowsNotes
              ? "Leave blank to keep the saved notes"
              : "Payment terms, rep’s name, delivery days…"
          }
        />
      </label>
      <button className="button full mt" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Save supplier"}
      </button>
    </form>
  );
}
