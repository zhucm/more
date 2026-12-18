_more_restore_zdotdir
if [[ "${ZDOTDIR-$HOME}" != "$_more_init_dir" && -r "${ZDOTDIR-$HOME}/.zprofile" ]]; then
  source "${ZDOTDIR-$HOME}/.zprofile"
fi
_more_save_zdotdir
