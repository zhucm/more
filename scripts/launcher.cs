using System;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using System.Diagnostics;

internal static class Launcher
{
    private const string Version = "__VERSION__";
    private static readonly string AppDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MORE", Version);

    [STAThread]
    private static void Main()
    {
        bool ownsMutex;
        using (var mutex = new Mutex(false, "Local\\MORE_Launcher_" + Version))
        {
            try
            {
                ownsMutex = mutex.WaitOne(0, false);
            }
            catch (AbandonedMutexException)
            {
                ownsMutex = true;
            }

            if (!ownsMutex)
            {
                MessageBox.Show("MORE 正在准备启动，请稍候。", "MORE", MessageBoxButtons.OK,
                    MessageBoxIcon.Information);
                return;
            }

            try
            {
                string executable = Path.Combine(AppDirectory, "more.exe");
                string marker = Path.Combine(AppDirectory, "core.complete");
                bool cached = File.Exists(marker) && File.Exists(executable);

                string archive = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "core-" + Version + ".zip");
                if (!cached && !File.Exists(archive))
                {
                    MessageBox.Show("未找到核心文件 core-" + Version + ".zip。请将它与 MORE 启动器放在同一目录。",
                        "MORE", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new SplashWindow(archive, executable, marker, cached));
            }
            finally
            {
                mutex.ReleaseMutex();
            }
        }
    }

    private static void StartApplication(string executable)
    {
        Process.Start(new ProcessStartInfo
        {
            FileName = executable,
            WorkingDirectory = AppDirectory,
            UseShellExecute = true
        });
    }

    private sealed class SplashWindow : Form
    {
        private readonly string archivePath;
        private readonly string executablePath;
        private readonly string markerPath;
        private readonly bool cached;
        private readonly Label status;
        private readonly Label percentage;
        private readonly ProgressBar progress;
        private readonly Label slogan;

        internal SplashWindow(string archive, string executable, string marker, bool hasCachedCore)
        {
            archivePath = archive;
            executablePath = executable;
            markerPath = marker;
            cached = hasCachedCore;

            Text = "MORE";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(440, 236);
            BackColor = Color.FromArgb(17, 20, 25);
            ForeColor = Color.FromArgb(228, 233, 240);
            ShowInTaskbar = false;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            DoubleBuffered = true;

            var logo = new PictureBox
            {
                Location = new Point(34, 28),
                Size = new Size(372, 82),
                SizeMode = PictureBoxSizeMode.Zoom,
                Image = LoadLogo()
            };
            Controls.Add(logo);

            status = new Label
            {
                AutoSize = false,
                Location = new Point(38, 133),
                Size = new Size(364, 24),
                Text = "正在解压核心文件…",
                Font = new Font("Microsoft YaHei UI", 10),
                ForeColor = Color.FromArgb(161, 173, 188)
            };
            Controls.Add(status);

            progress = new ProgressBar
            {
                Location = new Point(38, 171),
                Size = new Size(364, 12),
                Minimum = 0,
                Maximum = 100,
                Style = ProgressBarStyle.Continuous
            };
            Controls.Add(progress);

            percentage = new Label
            {
                AutoSize = false,
                Location = new Point(38, 192),
                Size = new Size(364, 22),
                Text = "0%",
                TextAlign = ContentAlignment.MiddleCenter,
                Font = new Font("Segoe UI", 9),
                ForeColor = Color.FromArgb(161, 173, 188)
            };
            Controls.Add(percentage);

            slogan = new Label
            {
                AutoSize = false,
                Location = new Point(38, 164),
                Size = new Size(364, 34),
                Text = "More to build",
                TextAlign = ContentAlignment.MiddleCenter,
                Font = new Font("Segoe UI", 13, FontStyle.Bold),
                ForeColor = Color.FromArgb(161, 173, 188),
                Visible = false
            };
            Controls.Add(slogan);

            Shown += OnShown;
        }

        private void OnShown(object sender, EventArgs e)
        {
            if (!cached)
            {
                ThreadPool.QueueUserWorkItem(ExtractCore);
                return;
            }

            status.Visible = false;
            progress.Visible = false;
            percentage.Visible = false;
            slogan.Visible = true;
            var timer = new System.Windows.Forms.Timer { Interval = 800 };
            timer.Tick += delegate
            {
                timer.Stop();
                timer.Dispose();
                try
                {
                    StartApplication(executablePath);
                    Close();
                }
                catch
                {
                    MessageBox.Show(this, "MORE 启动失败。", "MORE", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Close();
                }
            };
            timer.Start();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (var border = new Pen(Color.FromArgb(42, 48, 57)))
                e.Graphics.DrawRectangle(border, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
            using (var accent = new SolidBrush(Color.FromArgb(53, 224, 111)))
                e.Graphics.FillRectangle(accent, 0, 0, ClientSize.Width, 3);
        }

        private static Image LoadLogo()
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("launcher-logo.png"))
            using (var source = Image.FromStream(stream))
                return new Bitmap(source);
        }

        private void ExtractCore(object ignored)
        {
            try
            {
                if (Directory.Exists(AppDirectory)) Directory.Delete(AppDirectory, true);
                Directory.CreateDirectory(AppDirectory);

                using (ZipArchive archive = ZipFile.OpenRead(archivePath))
                {
                    long totalBytes = 0;
                    foreach (ZipArchiveEntry entry in archive.Entries) totalBytes += entry.Length;
                    long copiedBytes = 0;
                    string root = Path.GetFullPath(AppDirectory) + Path.DirectorySeparatorChar;
                    byte[] buffer = new byte[128 * 1024];
                    int lastProgress = -1;

                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        string destination = Path.GetFullPath(Path.Combine(root, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                        if (!destination.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException();

                        if (entry.FullName.EndsWith("/", StringComparison.Ordinal))
                        {
                            Directory.CreateDirectory(destination);
                            continue;
                        }

                        string directory = Path.GetDirectoryName(destination);
                        if (!Directory.Exists(directory)) Directory.CreateDirectory(directory);
                        using (Stream input = entry.Open())
                        using (var output = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            int read;
                            while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                            {
                                output.Write(buffer, 0, read);
                                copiedBytes += read;
                                if (totalBytes > 0)
                                {
                                    int value = (int)(copiedBytes * 100 / totalBytes);
                                    if (value != lastProgress)
                                    {
                                        lastProgress = value;
                                        ReportProgress(value);
                                    }
                                }
                            }
                        }
                    }
                }

                File.WriteAllText(markerPath, Version);
                BeginInvoke(new Action(delegate
                {
                    status.Text = "正在启动…";
                    progress.Value = 100;
                    percentage.Text = "100%";
                    StartApplication(executablePath);
                    Close();
                }));
            }
            catch
            {
                BeginInvoke(new Action(delegate
                {
                    MessageBox.Show(this, "解压核心文件失败。请确认核心包完整后重试。", "MORE",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Close();
                }));
            }
        }

        private void ReportProgress(int value)
        {
            BeginInvoke(new Action(delegate
            {
                progress.Value = Math.Max(progress.Minimum, Math.Min(progress.Maximum, value));
                percentage.Text = value + "%";
            }));
        }
    }
}
