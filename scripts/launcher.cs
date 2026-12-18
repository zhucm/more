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
        private static readonly Rectangle ProgressBounds = new Rectangle(38, 171, 364, 12);
        private int progressValue;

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

            string[] letters = { "M", "O", "R", "E" };
            for (int index = 0; index < letters.Length; index++)
            {
                Controls.Add(new PictureBox
                {
                    Location = new Point(76 + index * 72, 36),
                    Size = new Size(72, 66),
                    SizeMode = PictureBoxSizeMode.Zoom,
                    Image = LoadLogo(letters[index])
                });
            }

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

            Shown += OnShown;
        }

        private void OnShown(object sender, EventArgs e)
        {
            if (!cached)
            {
                if (!File.Exists(archivePath))
                {
                    MessageBox.Show(this, "请将 " + Path.GetFileName(archivePath) + " 与启动器放在同一目录。",
                        "MORE 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Close();
                    return;
                }
                ThreadPool.QueueUserWorkItem(ExtractCore);
                return;
            }

            status.Text = "正在启动工作台…";
            var timer = new System.Windows.Forms.Timer { Interval = 50 };
            timer.Tick += delegate
            {
                UpdateProgress(progressValue + 10);
                if (progressValue < 100) return;
                timer.Stop();
                timer.Dispose();
                ScheduleLaunch(150);
            };
            timer.Start();
        }

        private void ScheduleLaunch(int delay)
        {
            var timer = new System.Windows.Forms.Timer { Interval = delay };
            timer.Tick += delegate
            {
                timer.Stop();
                timer.Dispose();
                try
                {
                    StartApplication(executablePath);
                }
                catch
                {
                    MessageBox.Show(this, "MORE 启动失败。", "MORE", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                Close();
            };
            timer.Start();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            var borderColor = Color.FromArgb(42, 48, 57);
            using (var border = new Pen(borderColor))
                e.Graphics.DrawRectangle(border, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
            using (var track = new SolidBrush(borderColor))
                e.Graphics.FillRectangle(track, ProgressBounds);
            using (var accent = new SolidBrush(Color.FromArgb(53, 224, 111)))
            {
                e.Graphics.FillRectangle(accent, 0, 0, ClientSize.Width, 3);
                e.Graphics.FillRectangle(accent, ProgressBounds.X, ProgressBounds.Y,
                    ProgressBounds.Width * progressValue / 100, ProgressBounds.Height);
            }
        }

        private static Image LoadLogo(string letter)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(letter + ".png"))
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
                                    int value = Math.Min(99, (int)(copiedBytes * 100 / totalBytes));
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
                    status.Text = "解压完成，正在启动…";
                    UpdateProgress(100);
                    ScheduleLaunch(200);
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
            BeginInvoke(new Action(delegate { UpdateProgress(value); }));
        }

        private void UpdateProgress(int value)
        {
            progressValue = value;
            percentage.Text = value + "%";
            Invalidate(ProgressBounds);
        }
    }
}
