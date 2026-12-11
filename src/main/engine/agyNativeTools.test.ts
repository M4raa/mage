import { describe, expect, it } from 'vitest';
import { agyNativeTool } from './agyNativeTools';

// Argumentos medidos en agy 1.5.29 (rutas de ejemplo).
const PATH = 'C:\\proyecto\\a.txt';

describe('agyNativeTool', () => {
  it('agyNativeTool_readFile_readConFilePath', () => {
    expect(agyNativeTool('read_file', { Path: PATH, StartLine: 1, EndLine: 5 })).toEqual({ toolName: 'Read', input: { file_path: PATH } });
  });

  it('agyNativeTool_writeFileConOverwrite_writeCreado', () => {
    const tool = agyNativeTool('write_file', { Content: 'hola', Overwrite: true, Path: PATH });

    expect(tool).toEqual({ toolName: 'Write', input: { file_path: PATH, content: 'hola' } });
  });

  it('agyNativeTool_writeFileVacio_writeConContenidoVacio', () => {
    expect(agyNativeTool('write_file', { Content: '', Path: PATH })).toEqual({ toolName: 'Write', input: { file_path: PATH, content: '' } });
  });

  it('agyNativeTool_editFile_editConOldYNew', () => {
    const tool = agyNativeTool('edit_file', { Path: PATH, Replacement: 'dos', Target: 'uno' });

    expect(tool).toEqual({ toolName: 'Edit', input: { file_path: PATH, old_string: 'uno', new_string: 'dos' } });
  });

  it('agyNativeTool_editFileReplacementVacio_editQueBorra', () => {
    expect(agyNativeTool('edit_file', { Path: PATH, Replacement: '', Target: 'uno' })).toMatchObject({ input: { old_string: 'uno', new_string: '' } });
  });

  it('agyNativeTool_runCommand_bashConComando', () => {
    expect(agyNativeTool('run_command', { CommandLine: 'echo hola', WaitMsBeforeAsync: 5000, toolSummary: 'Echo hola' })).toEqual({
      toolName: 'Bash',
      input: { command: 'echo hola', description: 'Echo hola' },
    });
    expect(agyNativeTool('run_command', { CommandLine: 'ls' })).toEqual({ toolName: 'Bash', input: { command: 'ls' } });
  });

  it('agyNativeTool_rutaConBarraInicial_normalizada', () => {
    expect(agyNativeTool('read_file', { Path: '/C:/proyecto/a.txt' })).toEqual({ toolName: 'Read', input: { file_path: PATH } });
    expect(agyNativeTool('read_file', { Path: '/home/yo/a.txt' })).toEqual({ toolName: 'Read', input: { file_path: '/home/yo/a.txt' } });
  });

  it('agyNativeTool_sinPath_null', () => {
    expect(agyNativeTool('read_file', {})).toBeNull();
    expect(agyNativeTool('write_file', { Content: 'x', Path: '' })).toBeNull();
    expect(agyNativeTool('edit_file', { Path: 7, Target: 'a', Replacement: 'b' })).toBeNull();
  });

  it('agyNativeTool_argumentoQueFalta_null', () => {
    expect(agyNativeTool('write_file', { Path: PATH })).toBeNull();
    expect(agyNativeTool('edit_file', { Path: PATH, Target: '', Replacement: 'b' })).toBeNull();
    expect(agyNativeTool('edit_file', { Path: PATH, Target: 'a' })).toBeNull();
    expect(agyNativeTool('run_command', { CommandLine: null })).toBeNull();
  });

  it('agyNativeTool_nombreDesconocido_null', () => {
    expect(agyNativeTool('update_steps', { Path: PATH })).toBeNull();
    expect(agyNativeTool('', {})).toBeNull();
  });
});
