/**
 * In-memory collection used as the MVP persistence backend. It is intentionally
 * small and synchronous-friendly (async signatures) so it can later be swapped
 * for a Postgres/Prisma-backed implementation behind the same interface without
 * touching domain services.
 */
export interface Entity {
  id: string;
}

export interface Repository<T extends Entity> {
  insert(entity: T): Promise<T>;
  get(id: string): Promise<T | undefined>;
  require(id: string): Promise<T>;
  update(id: string, patch: Partial<T>): Promise<T>;
  replace(entity: T): Promise<T>;
  list(predicate?: (entity: T) => boolean): Promise<T[]>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
}

export class InMemoryCollection<T extends Entity> implements Repository<T> {
  private readonly rows = new Map<string, T>();

  constructor(private readonly name: string) {}

  async insert(entity: T): Promise<T> {
    if (this.rows.has(entity.id)) {
      throw new Error(`${this.name}: duplicate id ${entity.id}`);
    }
    this.rows.set(entity.id, structuredClone(entity));
    return structuredClone(entity);
  }

  async get(id: string): Promise<T | undefined> {
    const row = this.rows.get(id);
    return row ? structuredClone(row) : undefined;
  }

  async require(id: string): Promise<T> {
    const row = await this.get(id);
    if (!row) {
      throw new Error(`${this.name}: not found ${id}`);
    }
    return row;
  }

  async update(id: string, patch: Partial<T>): Promise<T> {
    const row = this.rows.get(id);
    if (!row) {
      throw new Error(`${this.name}: not found ${id}`);
    }
    const next = { ...row, ...patch, id: row.id };
    this.rows.set(id, structuredClone(next));
    return structuredClone(next);
  }

  async replace(entity: T): Promise<T> {
    if (!this.rows.has(entity.id)) {
      throw new Error(`${this.name}: not found ${entity.id}`);
    }
    this.rows.set(entity.id, structuredClone(entity));
    return structuredClone(entity);
  }

  async list(predicate?: (entity: T) => boolean): Promise<T[]> {
    const all = [...this.rows.values()].map((r) => structuredClone(r));
    return predicate ? all.filter(predicate) : all;
  }

  async delete(id: string): Promise<void> {
    this.rows.delete(id);
  }

  async clear(): Promise<void> {
    this.rows.clear();
  }
}
