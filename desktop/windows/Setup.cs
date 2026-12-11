using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("RUIBU 安装程序")]
[assembly: AssemblyProduct("RUIBU")]

internal static class Setup
{
    private const string AppName = "RUIBU";
    private const string ExecutableName = "RUIBU.exe";
    private const string IconDirectory = "resources";
    private const string IconName = "RUIBU.ico";

    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        string installDirectory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", AppName);
        if (MessageBox.Show("将安装 RUIBU 并创建桌面和开始菜单快捷方式。\n\n安装位置：" + installDirectory,
            "安装 RUIBU", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK)
            return 0;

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
                        using (Stream archive = Assembly.GetExecutingAssembly().GetManifestResourceStream("RUIBU.Payload"))
                            Extract(archive, installDirectory);
                    });
                    CreateShortcuts(installDirectory);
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
