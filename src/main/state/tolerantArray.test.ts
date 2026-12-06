import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { keepValidItems, tolerantArray } from './tolerantArray';

const ITEM = z.object({ id: z.string().min(1) });

describe('keepValidItems', () => {
  it('keepValidItems_emptyList_returnsEmptyWithoutDiscards', () => {
    // Arrange / Act
    const result = keepValidItems([], ITEM);
    // Assert
    expect(result).toEqual({ items: [], discarded: 0 });
  });

  it('keepValidItems_allValid_keepsAllInOrder', () => {
    // Arrange
    const value = [{ id: 'b' }, { id: 'a' }];
    // Act
    const result = keepValidItems(value, ITEM);
    // Assert
    expect(result).toEqual({ items: [{ id: 'b' }, { id: 'a' }], discarded: 0 });
  });

  it('keepValidItems_oneInvalid_keepsTheOthersInOrder', () => {
    // Arrange
    const value = [{ id: 'b' }, { id: '' }, { id: 'a' }];
    // Act
    const result = keepValidItems(value, ITEM);
    // Assert
    expect(result).toEqual({ items: [{ id: 'b' }, { id: 'a' }], discarded: 1 });
  });

  it('keepValidItems_allInvalid_returnsEmptyAndCountsThem', () => {
    // Arrange
    const value = [42, null, { id: '' }];
    // Act
    const result = keepValidItems(value, ITEM);
    // Assert
    expect(result).toEqual({ items: [], discarded: 3 });
  });

  it.each([['texto'], [42], [{ id: 'a' }], [true]])('keepValidItems_notAList_returnsEmptyAndCountsOne (%j)', (value) => {
    // Arrange / Act
    const result = keepValidItems(value, ITEM);
    // Assert
    expect(result).toEqual({ items: [], discarded: 1 });
  });

  it('keepValidItems_null_returnsEmptyAndCountsOne', () => {
    // Arrange / Act
    const result = keepValidItems(null, ITEM);
    // Assert
    expect(result).toEqual({ items: [], discarded: 1 });
  });

  it('keepValidItems_undefined_returnsEmptyWithoutDiscards', () => {
    // Arrange / Act
    const result = keepValidItems(undefined, ITEM);
    // Assert
    expect(result).toEqual({ items: [], discarded: 0 });
  });

  it('keepValidItems_itemSchemaTransforms_returnsParsedValues', () => {
    // Arrange
    const trimmed = z.string().trim().min(1);
    // Act
    const result = keepValidItems([' a ', '  '], trimmed);
    // Assert
    expect(result).toEqual({ items: ['a'], discarded: 1 });
  });
});

describe('tolerantArray', () => {
  it('tolerantArray_oneInvalidInsideObject_keepsTheOthersAndReportsOne', () => {
    // Arrange
    const onDiscard = vi.fn();
    const schema = z.object({ list: tolerantArray(ITEM, onDiscard) });
    // Act
    const result = schema.parse({ list: [{ id: 'a' }, { id: 7 }] });
    // Assert
    expect(result).toEqual({ list: [{ id: 'a' }] });
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onDiscard).toHaveBeenCalledWith(1);
  });

  it('tolerantArray_missingKey_returnsEmptyWithoutReporting', () => {
    // Arrange
    const onDiscard = vi.fn();
    const schema = z.object({ list: tolerantArray(ITEM, onDiscard) });
    // Act
    const result = schema.parse({});
    // Assert
    expect(result).toEqual({ list: [] });
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('tolerantArray_allValid_doesNotReport', () => {
    // Arrange
    const onDiscard = vi.fn();
    // Act
    const result = tolerantArray(ITEM, onDiscard).parse([{ id: 'a' }]);
    // Assert
    expect(result).toEqual([{ id: 'a' }]);
    expect(onDiscard).not.toHaveBeenCalled();
  });
});
