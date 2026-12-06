import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { keepValidEntries, keepValidItems, tolerantArray, tolerantRecord } from './tolerantArray';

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

const PCT = z.number().int().min(0).max(100);

describe('keepValidEntries', () => {
  it('keepValidEntries_emptyObject_returnsEmptyWithoutDiscards', () => {
    // Arrange / Act
    const result = keepValidEntries({}, PCT);
    // Assert
    expect(result).toEqual({ entries: {}, discarded: 0 });
  });

  it('keepValidEntries_allValid_keepsAllInOrder', () => {
    // Arrange
    const value = { b: 10, a: 20 };
    // Act
    const result = keepValidEntries(value, PCT);
    // Assert
    expect(result).toEqual({ entries: { b: 10, a: 20 }, discarded: 0 });
    expect(Object.keys(result.entries)).toEqual(['b', 'a']);
  });

  it('keepValidEntries_emptyKey_discardsOnlyThatEntry', () => {
    // Arrange
    const value = { a: 10, '': 20, b: 30 };
    // Act
    const result = keepValidEntries(value, PCT);
    // Assert
    expect(result).toEqual({ entries: { a: 10, b: 30 }, discarded: 1 });
  });

  it('keepValidEntries_oneInvalidValue_keepsTheOthers', () => {
    // Arrange
    const value = { a: 10, b: 101, c: '30' };
    // Act
    const result = keepValidEntries(value, PCT);
    // Assert
    expect(result).toEqual({ entries: { a: 10 }, discarded: 2 });
  });

  it.each([['texto'], [42], [true], [[1, 2]]])('keepValidEntries_notAnObject_returnsEmptyAndCountsOne (%j)', (value) => {
    // Arrange / Act
    const result = keepValidEntries(value, PCT);
    // Assert
    expect(result).toEqual({ entries: {}, discarded: 1 });
  });

  it('keepValidEntries_null_returnsEmptyAndCountsOne', () => {
    // Arrange / Act
    const result = keepValidEntries(null, PCT);
    // Assert
    expect(result).toEqual({ entries: {}, discarded: 1 });
  });

  it('keepValidEntries_undefined_returnsEmptyWithoutDiscards', () => {
    // Arrange / Act
    const result = keepValidEntries(undefined, PCT);
    // Assert
    expect(result).toEqual({ entries: {}, discarded: 0 });
  });

  it('keepValidEntries_entrySchemaTransforms_returnsParsedValues', () => {
    // Arrange
    const trimmed = z.string().trim().min(1);
    // Act
    const result = keepValidEntries({ a: ' x ', b: '  ' }, trimmed);
    // Assert
    expect(result).toEqual({ entries: { a: 'x' }, discarded: 1 });
  });
});

describe('tolerantRecord', () => {
  it('tolerantRecord_oneInvalidInsideObject_keepsTheOthersAndReportsOne', () => {
    // Arrange
    const onDiscard = vi.fn();
    const schema = z.object({ map: tolerantRecord(PCT, onDiscard) });
    // Act
    const result = schema.parse({ map: { a: 10, '': 20 } });
    // Assert
    expect(result).toEqual({ map: { a: 10 } });
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onDiscard).toHaveBeenCalledWith(1);
  });

  it('tolerantRecord_missingKey_returnsEmptyWithoutReporting', () => {
    // Arrange
    const onDiscard = vi.fn();
    const schema = z.object({ map: tolerantRecord(PCT, onDiscard) });
    // Act
    const result = schema.parse({});
    // Assert
    expect(result).toEqual({ map: {} });
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('tolerantRecord_allValid_doesNotReport', () => {
    // Arrange
    const onDiscard = vi.fn();
    // Act
    const result = tolerantRecord(PCT, onDiscard).parse({ a: 10 });
    // Assert
    expect(result).toEqual({ a: 10 });
    expect(onDiscard).not.toHaveBeenCalled();
  });
});
