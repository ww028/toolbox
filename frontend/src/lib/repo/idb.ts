export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

// Only await IndexedDB requests inside work: other I/O can close the transaction.
export async function transaction<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const tx = db.transaction(stores, mode)
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('本地存储事务已取消'))
  })
  const result = work(tx).catch((error) => {
    try { tx.abort() } catch { /* already aborted */ }
    throw error
  })
  return (await Promise.all([result, committed]))[0]
}
