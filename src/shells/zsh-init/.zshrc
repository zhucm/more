_more_restore_zdotdir
if [[ "$HISTFILE" == "$_more_init_dir/.zsh_history" ]]; then
  HISTFILE="${ZDOTDIR:-$HOME}/.zsh_history"
fi
if [[ "${ZDOTDIR-$HOME}" != "$_more_init_dir" && -r "${ZDOTDIR-$HOME}/.zshrc" ]]; then
  source "${ZDOTDIR-$HOME}/.zshrc"
fi
_more_save_zdotdir
