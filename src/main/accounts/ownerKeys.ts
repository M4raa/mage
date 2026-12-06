import { createHmac } from 'node:crypto';
import { accountOwnerKey, type OwnerKeyer } from './accountOwnerKey';

// La clave aleatoria local con la que se calculan las claves de dueño (accountOwnerKey). Se crea una vez, vive en la
// carpeta de datos de Mage (nunca en la caché de consumo ni en el renderer) y, si falta o no se puede leer, se crea otra:
// `id()` identifica la vigente para que la caché hecha con otra se relea. Ver docs/arquitectura/uso.md#invariantes-y-trampas.

const SECRET_BYTES = 32;
const SECRET_HEX = new RegExp(`^[0-9a-f]{${SECRET_BYTES * 2}}$`);
const ID_DOMAIN = 'mage-usage-owner-id';
const ID_HEX_CHARS = 16;

export interface OwnerKeysDeps {
  // El texto del fichero de la clave, o null si no existe.
  readonly readSecret: () => string | null;
  // Escritura atómica del fichero de la clave.
  readonly writeSecret: (text: string) => void;
  readonly randomBytes: (size: number) => Buffer;
  readonly warn: (message: string, data?: unknown) => void;
}

export class OwnerKeys {
  private secret: Buffer | null = null;

  constructor(private readonly deps: OwnerKeysDeps) {}

  readonly keyOf: OwnerKeyer = (accountUuid) => accountOwnerKey(accountUuid, this.current());

  // Identificador de la clave vigente (no la revela): la caché guarda el de la clave con la que se hizo.
  id(): string {
    return createHmac('sha256', this.current()).update(ID_DOMAIN).digest('hex').slice(0, ID_HEX_CHARS);
  }

  private current(): Buffer {
    this.secret ??= this.loadOrCreate();
    return this.secret;
  }

  private loadOrCreate(): Buffer {
    const text = this.deps.readSecret();
    const stored = text === null ? null : text.trim();
    if (stored !== null && SECRET_HEX.test(stored)) return Buffer.from(stored, 'hex');
    if (stored !== null) this.deps.warn('Clave local del consumo ilegible: se crea otra y se releen las transcripciones', { chars: stored.length });
    const created = this.deps.randomBytes(SECRET_BYTES);
    this.deps.writeSecret(created.toString('hex'));
    return created;
  }
}
