import { describe, expect, it } from 'vitest';
import {
  buildMacOsFolderPickerScript,
  buildPythonFolderPickerScript,
  buildWindowsPowerShellFolderPickerScript,
  cancelActiveDirectoryPicker,
} from '../server/domains/fsService.js';

describe('native folder picker', () => {
  it('builds a topmost HiDPI tkinter askdirectory script using env initialdir', () => {
    const script = buildPythonFolderPickerScript();
    expect(script).toContain("root.attributes('-topmost', True)");
    expect(script).toContain('filedialog.askdirectory');
    expect(script).toContain('GUILD_PICKER_INIT_DIR');
    expect(script).toContain('os.path.normpath');
  });

  it('builds a macOS AppleScript Finder folder picker with safe env initialPath and cancel handling', () => {
    const script = buildMacOsFolderPickerScript();
    expect(script).toContain('WORTHYHALL_PICKER_INIT_DIR');
    expect(script).toContain('choose folder with prompt');
    expect(script).toContain('POSIX path of chosenFolder');
    expect(script).toContain('on error number -128');
  });

  it('builds a Windows PowerShell FolderBrowserDialog fallback script', () => {
    const script = buildWindowsPowerShellFolderPickerScript();
    expect(script).toContain('System.Windows.Forms.FolderBrowserDialog');
    expect(script).toContain('WORTHYHALL_PICKER_INIT_DIR');
  });

  it('returns false when cancelling with no active picker', () => {
    expect(cancelActiveDirectoryPicker()).toBe(false);
  });
});
