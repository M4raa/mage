import type { DelegationRecord } from '@shared/conversationIndex';
import { MagePolicyError } from './errors';
export const DEFAULT_MAX_DELEGATION_DEPTH = 3;
export const MAX_DELEGATION_DEPTH = 5;

// La cadena con la que una conversación cuenta como DELEGADA (sin tarjeta «Lanzar» al crear, con usuario o no). Una
// `detached` guarda su cadena solo para el tope de profundidad, pero es una conversación normal: sin «Encargada por»
// (`createdBy` null) no es delegada.
export function delegateChainOf(record: DelegationRecord): readonly string[] {
  return record.createdBy === null ? [] : record.creatorChain;
}

export function validateDelegation(input: { creatorChain: readonly string[]; callerId?: string; maxDepth?: number }): string[] {
  const { creatorChain, callerId, maxDepth = DEFAULT_MAX_DELEGATION_DEPTH } = input;
  if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > MAX_DELEGATION_DEPTH) {
    throw new MagePolicyError(`delegation_invalid_depth: valor recibido ${maxDepth}`);
  }
  const ancestors = new Set(creatorChain);
  const chain = callerId === undefined ? [] : [...creatorChain, callerId];
  if (ancestors.size !== creatorChain.length || (callerId !== undefined && ancestors.has(callerId))) {
    throw new MagePolicyError(`delegation_cycle: ${[...creatorChain, ...(callerId === undefined ? [] : [callerId])].join('→')}`);
  }
  if (chain.length >= maxDepth) throw new MagePolicyError(`delegation_depth_exceeded: máximo ${maxDepth}, cadena ${chain.join('→')}`);
  return chain;
}
