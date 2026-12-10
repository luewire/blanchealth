"use client";

import { Suspense } from "react";
import { QueueLedger } from "@/components/admin/QueueLedger";
import { TableSkeleton } from "@/components/admin/StateViews";

export default function AdminQueuePage() {
  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-head__title">Ledger Antrean</h1>
          <p className="page-head__sub">
            Perintah dashboard, webhook provider, dan event kanal tanpa muatan payload mentah.
          </p>
        </div>
      </header>

      <Suspense fallback={<TableSkeleton rows={6} />}>
        <QueueLedger />
      </Suspense>
    </>
  );
}
