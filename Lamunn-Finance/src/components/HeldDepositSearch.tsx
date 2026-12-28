"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";

export default function HeldDepositSearch({ query, resultCount }: { query: string; resultCount: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [text, setText] = useState(query);
  const [pending, startTransition] = useTransition();

  useEffect(() => setText(query), [query]);

  function search(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    const nextQuery = value.trim();
    if (nextQuery) params.set("q", nextQuery);
    else params.delete("q");

    const queryString = params.toString();
    startTransition(() => router.push(queryString ? `${pathname}?${queryString}` : pathname, { scroll: false }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    search(text);
  }

  return (
    <form role="search" onSubmit={submit} className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
      <label htmlFor="held-deposit-search" className="mb-1.5 block text-sm font-medium text-gray-700">
        ค้นหามัดจำที่ไหน / เรื่องอะไร
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="held-deposit-search"
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="พิมพ์ชื่อสถานที่หรือเรื่องที่มัดจำ"
          className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm"
        />
        <button type="submit" disabled={pending} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          <Search size={16} aria-hidden="true" />
          ค้นหา
        </button>
        {(query || text) && (
          <button type="button" disabled={pending} onClick={() => { setText(""); search(""); }} className="rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700 disabled:opacity-50">
            ล้าง
          </button>
        )}
        <span role="status" className="text-sm text-gray-500">
          {pending ? "กำลังค้นหา…" : query ? `พบ ${resultCount} รายการ` : ""}
        </span>
      </div>
    </form>
  );
}
