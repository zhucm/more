typeset -g _more_init_dir="$ZDOTDIR"
if [[ -n "$MORE_USER_ZDOTDIR" ]]; then
  export ZDOTDIR="$MORE_USER_ZDOTDIR"
else
  unset ZDOTDIR
fi
unset MORE_USER_ZDOTDIR

_more_save_zdotdir() {
  typeset -g _more_user_has_zdotdir="${ZDOTDIR+x}"
  typeset -g _more_user_zdotdir="${ZDOTDIR-}"
  export ZDOTDIR="$_more_init_dir"
}

_more_restore_zdotdir() {
  if [[ -n "$_more_user_has_zdotdir" ]]; then
    export ZDOTDIR="$_more_user_zdotdir"
  else
    unset ZDOTDIR
  fi
}

if [[ "${ZDOTDIR-$HOME}" != "$_more_init_dir" && -r "${ZDOTDIR-$HOME}/.zshenv" ]]; then
  source "${ZDOTDIR-$HOME}/.zshenv"
fi
_more_save_zdotdir
