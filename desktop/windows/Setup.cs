using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("RUIBU 安装程序")]
[assembly: AssemblyProduct("RUIBU")]

internal static class Setup
{
    private const string AppName = "RUIBU";
    private const string ExecutableName = "RUIBU.exe";
    private const string IconDirectory = "resources";
    private const string IconName = "RUIBU.ico";
    private const string InstallKey = @"Software\RUIBU";
    private const string InstallMarker = ".ruibu-install";
    private const string InstallLocation = "InstallLocation";

    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        using (var mutex = new Mutex(false, @"Local\RUIBU.Setup"))
        {
            try
            {
                if (!mutex.WaitOne(0))
                {
                    MessageBox.Show("RUIBU 安装程序已经打开。", "安装 RUIBU");
                    return 1;
                }
            }
            catch (AbandonedMutexException)
            {
                // 上次安装中断，当前进程可以继续安装。
            }
            try { return RunSetup(); }
            finally { mutex.ReleaseMutex(); }
        }
    }

    private static int RunSetup()
    {
        string installDirectory;
        try { installDirectory = ChooseInstallDirectory(FindInstallDirectory()); }
        catch (Exception error)
        {
            MessageBox.Show("无法读取安装位置。\n\n" + error.Message, "安装 RUIBU",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        if (installDirectory == null) return 0;
        if (Process.GetProcessesByName(AppName).Length != 0)
        {
            MessageBox.Show("请先退出正在运行的 RUIBU，再打开安装包。",
                "安装 RUIBU", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }

        int result = 1;
        bool installing = true;
        using (var window = new Form
        {
            Text = "正在安装 RUIBU",
            StartPosition = FormStartPosition.CenterScreen,
            ClientSize = new Size(360, 105),
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MinimizeBox = false,
            MaximizeBox = false,
            AutoScaleMode = AutoScaleMode.Dpi
        })
        {
            window.Controls.Add(new Label
            {
                Text = "正在解包 RUIBU 程序文件，请稍候。",
                AutoSize = true,
                Location = new Point(19, 19)
            });
            window.Controls.Add(new ProgressBar
            {
                Location = new Point(19, 49),
                Size = new Size(322, 19),
                Style = ProgressBarStyle.Marquee
            });
            window.FormClosing += (sender, args) => { args.Cancel = installing; };
            window.Shown += async (sender, args) =>
            {
                try
                {
                    await Task.Run(() =>
                    {
                        PrepareInstallDirectory(installDirectory);
                        using (Stream archive = Assembly.GetExecutingAssembly().GetManifestResourceStream("RUIBU.Payload"))
                            Extract(archive, installDirectory);
                    });
                    CreateShortcuts(installDirectory);
                    using (RegistryKey key = Registry.CurrentUser.CreateSubKey(InstallKey))
                        key.SetValue(InstallLocation, installDirectory, RegistryValueKind.String);
                    File.WriteAllText(Path.Combine(installDirectory, ".ruibu-guide"), Guid.NewGuid().ToString("N"));
                    result = 0;
                    MessageBox.Show(window, "安装完成。现在可以从桌面或开始菜单打开 RUIBU。",
                        "RUIBU", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                catch (Exception error)
                {
                    MessageBox.Show(window, "安装未完成。请确认 RUIBU 已退出并且磁盘有可用空间。\n\n" + error.Message,
                        "RUIBU", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                finally
                {
                    installing = false;
                    window.Close();
                }
            };
            Application.Run(window);
        }
        return result;
    }

    private static string FindInstallDirectory()
    {
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(InstallKey))
        {
            string previous = key == null ? null : key.GetValue(InstallLocation) as string;
            if (IsInstalled(previous)) return previous;
        }
        string shortcut = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk");
        if (File.Exists(shortcut))
        {
            try
            {
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                string target = shell.CreateShortcut(shortcut).TargetPath;
                if (Path.IsPathRooted(target) &&
                    string.Equals(Path.GetFileName(target), ExecutableName, StringComparison.OrdinalIgnoreCase))
                {
                    string folder = Path.GetDirectoryName(target);
                    if (IsInstalled(folder)) return folder;
                }
            }
            catch (System.Runtime.InteropServices.COMException)
            {
                // 无法读取旧快捷方式时，仍可从默认目录安装或手动浏览。
            }
        }
        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", AppName);
    }

    private static bool IsInstalled(string path)
    {
        return !string.IsNullOrWhiteSpace(path) &&
            File.Exists(Path.Combine(path, ExecutableName)) &&
            File.Exists(Path.Combine(path, IconDirectory, "app.asar")) &&
            File.Exists(Path.Combine(path, "libEGL.dll"));
    }

    private static string NormalizeInstallDirectory(string value)
    {
        string path = Environment.ExpandEnvironmentVariables(value.Trim().Trim('"'));
        string root = Path.GetPathRoot(path);
        if (string.IsNullOrEmpty(root) || root.Length < 3)
            throw new ArgumentException("请输入完整路径，例如 D:\\RUIBU。");
        path = Path.GetFullPath(path);
        if (string.Equals(path.TrimEnd('\\', '/'), root.TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase))
            path = Path.Combine(root, AppName);
        return path.TrimEnd('\\', '/');
    }

    private static void CheckInstallDirectory(string path)
    {
        if (File.Exists(path)) throw new IOException("这个位置已有同名文件，请换一个文件夹。");
        if (!Directory.Exists(path) || IsInstalled(path)) return;
        var marker = Path.Combine(path, InstallMarker);
        if (File.Exists(marker) && File.ReadAllText(marker) == AppName) return;
        using (var entries = Directory.EnumerateFileSystemEntries(path).GetEnumerator())
        {
            if (entries.MoveNext())
                throw new IOException("这个文件夹已有其他文件。请选择空文件夹，或在路径末尾添加一个 RUIBU 子文件夹。");
        }
    }

    private static void PrepareInstallDirectory(string path)
    {
        CheckInstallDirectory(path);
        Directory.CreateDirectory(path);
        File.WriteAllText(Path.Combine(path, InstallMarker), AppName);
    }

    private static string ChooseInstallDirectory(string initialPath)
    {
        string selected = null;
        using (var window = new Form
        {
            Text = "安装 RUIBU",
            ClientSize = new Size(540, 175),
            StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MinimizeBox = false,
            MaximizeBox = false,
            AutoScaleMode = AutoScaleMode.Dpi
        })
        {
            var caption = new Label { Text = "选择安装位置", AutoSize = true, Location = new Point(18, 18) };
            var path = new TextBox { Text = initialPath, Location = new Point(18, 43), Width = 410, AccessibleName = "安装位置" };
            var browse = new Button { Text = "浏览…", Location = new Point(438, 41), Size = new Size(84, 27) };
            var help = new Label
            {
                Location = new Point(18, 79),
                Size = new Size(504, 38)
            };
            var confirm = new Button { Text = "安装", Location = new Point(350, 128), Size = new Size(82, 28) };
            var cancel = new Button { Text = "取消", DialogResult = DialogResult.Cancel, Location = new Point(440, 128), Size = new Size(82, 28) };
            Action refreshMode = () =>
            {
                bool updating = false;
                try { updating = IsInstalled(NormalizeInstallDirectory(path.Text)); }
                catch (ArgumentException) { }
                catch (NotSupportedException) { }
                catch (PathTooLongException) { }
                confirm.Text = updating ? "覆盖升级" : "安装";
                help.Text = updating ?
                    "已找到安装目录，覆盖升级会保留你的笔记。" :
                    "点「浏览」选择磁盘或文件夹，也可以直接输入安装路径。";
            };
            path.TextChanged += (sender, args) => refreshMode();
            refreshMode();
            browse.Click += (sender, args) =>
            {
                using (var dialog = new FolderBrowserDialog())
                {
                    dialog.Description = "选择磁盘或文件夹。安装程序会在选定位置使用或创建 RUIBU 文件夹。";
                    if (Directory.Exists(path.Text)) dialog.SelectedPath = path.Text;
                    if (dialog.ShowDialog(window) != DialogResult.OK) return;
                    string folder = dialog.SelectedPath.TrimEnd('\\', '/');
                    if (IsInstalled(dialog.SelectedPath) ||
                        string.Equals(Path.GetFileName(folder), AppName, StringComparison.OrdinalIgnoreCase))
                        path.Text = dialog.SelectedPath;
                    else
                        path.Text = Path.Combine(dialog.SelectedPath, AppName);
                }
            };
            confirm.Click += (sender, args) =>
            {
                try
                {
                    string folder = NormalizeInstallDirectory(path.Text);
                    CheckInstallDirectory(folder);
                    selected = folder;
                    window.DialogResult = DialogResult.OK;
                }
                catch (Exception error)
                {
                    MessageBox.Show(window, error.Message, window.Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            };
            window.Controls.AddRange(new Control[] { caption, path, browse, help, confirm, cancel });
            window.AcceptButton = confirm;
            window.CancelButton = cancel;
            return window.ShowDialog() == DialogResult.OK ? selected : null;
        }
    }

    internal static void Extract(Stream stream, string installDirectory)
    {
        if (stream == null) throw new InvalidDataException("安装包缺少程序文件。");
        string root = Path.GetFullPath(installDirectory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read, true))
        {
            if (archive.GetEntry(ExecutableName) == null || archive.GetEntry("resources/app.asar") == null ||
                archive.GetEntry(IconDirectory + "/" + IconName) == null)
                throw new InvalidDataException("安装包内的程序文件不完整。");
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                if (entry.Name.Length == 0) continue;
                string path = Path.GetFullPath(Path.Combine(root, entry.FullName));
                if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase) || entry.FullName.IndexOf(':') >= 0)
                    throw new InvalidDataException("安装包内存在无效路径。");
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                string pending = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try
                {
                    using (Stream source = entry.Open())
                    using (var output = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        source.CopyTo(output);
                    if (File.Exists(path)) File.Replace(pending, path, null);
                    else File.Move(pending, path);
                }
                finally
                {
                    if (File.Exists(pending)) File.Delete(pending);
                }
            }
        }
    }

    private static void CreateShortcuts(string installDirectory)
    {
        foreach (Environment.SpecialFolder location in new[]
        {
            Environment.SpecialFolder.DesktopDirectory,
            Environment.SpecialFolder.Programs
        })
        {
            string folder = Environment.GetFolderPath(location, Environment.SpecialFolderOption.Create);
            CreateShortcut(Path.Combine(folder, AppName + ".lnk"), installDirectory);
        }
    }

    private static void CreateShortcut(string shortcutPath, string installDirectory)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(shortcutPath);
        link.TargetPath = Path.Combine(installDirectory, ExecutableName);
        link.WorkingDirectory = installDirectory;
        link.IconLocation = Path.Combine(installDirectory, IconDirectory, IconName) + ",0";
        link.Description = "打开 RUIBU";
        link.Save();
    }
}
